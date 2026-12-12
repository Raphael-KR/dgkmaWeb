// The only filesystem sink is downstream of age. Do not use a subprocess shell
// or forward either child's diagnostic stream: libpq can include connection data.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export const sha256 = (data) => createHash("sha256").update(data).digest("hex");

export class BackupFailure extends Error {}
export function check(ok, reason) {
  if (!ok) throw new BackupFailure(reason);
}

function childProcess(command, args, env) {
  const child = spawn(command, args, { env: { PATH: process.env.PATH, ...env } });
  let warnings = false;
  child.stderr.on("data", () => {
    warnings = true;
  });
  const done = new Promise((resolve, reject) => {
    child.once("error", () => reject(new BackupFailure(command + "-spawn")));
    child.once("close", (code) => {
      if (code !== 0) reject(new BackupFailure(command + "-failed"));
      else if (command === "pg_dump" && warnings) reject(new BackupFailure("pg_dump-warning"));
      else resolve();
    });
  });
  return { child, done };
}

export async function encrypt(ctx, name, input) {
  const path = join(ctx.output, name);
  const output = createWriteStream(path, { flags: "wx", mode: 0o600 });
  const { child, done } = childProcess("age", ["-e", "-r", ctx.recipient]);
  const hash = createHash("sha256");
  const digest = new Transform({
    transform(chunk, _encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  });
  try {
    await Promise.all([done, pipeline(input, child.stdin), pipeline(child.stdout, digest, output)]);
    const { size } = await stat(path);
    check(size > 0 && size === output.bytesWritten, "ciphertext-length");
    return { name, bytes: size, sha256: hash.digest("hex") };
  } finally {
    if (child.exitCode === null) child.kill();
  }
}

const emptyTableNames = ["session", "kakao_oauth_states"];

// information_schema.columns hides relations outside the backup role's grants.
// Read the entire public column inventory from catalogs, retaining the v1 field
// names and ordering. Only the two excluded tables need a separate description.
export async function readBackupSchema(client) {
  const { rows: columns } = await client.query(`SELECT
      c.relname AS table_name, a.attname AS column_name, a.attnum AS ordinal_position,
      CASE WHEN t.typelem <> 0 AND t.typlen = -1 THEN 'ARRAY'
           WHEN t.typnamespace = 'pg_catalog'::regnamespace THEN pg_catalog.format_type(t.oid, NULL)
           ELSE 'USER-DEFINED' END AS data_type,
      t.typname AS udt_name, CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS is_nullable,
      pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS column_default
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
    JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
    LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p','v','f')
      AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY c.relname, a.attnum`);
  const { rows: emptyTables } = await client.query(
    `SELECT c.relname AS name,
      (SELECT json_agg(json_build_object(
          'position', a.attnum, 'name', a.attname,
          'type', pg_catalog.format_type(a.atttypid, a.atttypmod),
          'notNull', a.attnotnull, 'default', pg_catalog.pg_get_expr(d.adbin, d.adrelid)
        ) ORDER BY a.attnum)
        FROM pg_catalog.pg_attribute a
        LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
        WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns,
      (SELECT json_agg(json_build_object(
          'name', k.conname, 'kind', k.contype, 'definition', pg_catalog.pg_get_constraintdef(k.oid)
        ) ORDER BY k.conname)
        FROM pg_catalog.pg_constraint k WHERE k.conrelid = c.oid) AS constraints,
      COALESCE((SELECT json_agg(json_build_object(
          'name', idx.relname, 'definition', pg_catalog.pg_get_indexdef(i.indexrelid)
        ) ORDER BY idx.relname)
        FROM pg_catalog.pg_index i
        JOIN pg_catalog.pg_class idx ON idx.oid = i.indexrelid
        WHERE i.indrelid = c.oid AND NOT EXISTS (
          SELECT FROM pg_catalog.pg_constraint k WHERE k.conrelid = c.oid
            AND k.conindid = i.indexrelid AND k.contype IN ('p','u','x')
        )), '[]'::json) AS indexes
    FROM pg_catalog.pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
      AND c.relname = ANY($1::name[])
    ORDER BY array_position($1::name[], c.relname)`,
    [emptyTableNames],
  );
  check(
    emptyTables.length === emptyTableNames.length &&
      emptyTables.every(
        (table, index) =>
          table.name === emptyTableNames[index] &&
          table.columns?.length > 0 &&
          table.columns.length === columns.filter((col) => col.table_name === table.name).length &&
          table.constraints?.some((constraint) => constraint.kind === "p"),
      ),
    "incomplete-empty-tables",
  );
  return {
    columnsSource: "pg_catalog-v1",
    columnsSha256: sha256(JSON.stringify(columns)),
    excludedRows: emptyTableNames,
    emptyTables,
  };
}

export async function dumpDatabase(ctx, db, snapshot) {
  const { host, port, database, user, password } = db;
  const { child, done } = childProcess(
    "pg_dump",
    [
      "--no-password",
      "--format=custom",
      "--schema=public",
      "--no-owner",
      "--no-privileges",
      ...emptyTableNames.map((name) => "--exclude-table=public." + name),
      "--lock-wait-timeout=10s",
      "--snapshot=" + snapshot,
    ],
    {
      PGHOST: host,
      PGPORT: String(port),
      PGDATABASE: database,
      PGUSER: user,
      PGPASSWORD: password,
      PGSSLMODE: "verify-full",
      PGSSLROOTCERT: process.env.SSL_CERT_FILE || "system",
      PGCONNECT_TIMEOUT: "15",
      PGOPTIONS: "-c default_transaction_read_only=on",
    },
  );
  child.stdin.end();
  try {
    const [file] = await Promise.all([encrypt(ctx, "database.dump.age", child.stdout), done]);
    return file;
  } finally {
    if (child.exitCode === null) child.kill();
  }
}

const block = 512;
const padded = (size) => Math.ceil(size / block) * block;

// POSIX ustar regular files only. The encrypted manifest maps these opaque
// archive entry names to storage paths; no client-supplied path reaches tar.
function header(entry, size) {
  check(/^[a-f0-9]{64}$/.test(entry) && size < 8 * 1024 ** 3, "tar-entry");
  const buf = Buffer.alloc(block);
  const octal = (offset, width, number) =>
    buf.write(number.toString(8).padStart(width - 1, "0"), offset, "ascii");
  buf.write(entry);
  octal(100, 8, 0o600);
  octal(108, 8, 0);
  octal(116, 8, 0);
  octal(124, 12, size);
  octal(136, 12, 0);
  buf.fill(32, 148, 156);
  buf.write("0", 156);
  buf.write("ustar", 257);
  buf.write("00", 263);
  const checksum = buf.reduce((sum, value) => sum + value, 0);
  buf.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148, "ascii");
  return buf;
}

// Bound the working set even when multiple objects are prefetched from App Storage.
function* groups(items, limit, count, cost) {
  let group = [];
  let bytes = 0;
  for (const item of items) {
    const size = cost(item);
    if (group.length && (bytes + size > limit || group.length === count)) {
      yield group;
      group = [];
      bytes = 0;
    }
    group.push(item);
    bytes += size;
  }
  if (group.length) yield group;
}

async function* tar(entries, stream) {
  for (const batch of groups(entries, 16 * 1024 ** 2, 20, (file) => file.bytes)) {
    // Large entries go straight to the pipe, without buffering an entire video.
    const buffered =
      batch.length === 1
        ? null
        : await Promise.all(
            batch.map(async (file) => {
              const chunks = [];
              let size = 0;
              for await (const chunk of stream(file)) {
                size += chunk.length;
                check(size <= file.bytes, "object-overflow");
                chunks.push(chunk);
              }
              return chunks;
            }),
          );
    for (const [index, file] of batch.entries()) {
      yield header(file.entry, file.bytes);
      const hash = createHash("sha256");
      let size = 0;
      for await (const chunk of buffered?.[index] ?? stream(file)) {
        hash.update(chunk);
        size += chunk.length;
        check(size <= file.bytes, "object-overflow");
        yield chunk;
      }
      const digest = hash.digest("hex");
      check(size === file.bytes, "object-truncated");
      check(!file.sha256 || file.sha256 === digest, "object-hash");
      file.sha256 = digest;
      if (padded(size) > size) yield Buffer.alloc(padded(size) - size);
    }
  }
  yield Buffer.alloc(2 * block);
}

export async function packObjects(ctx, objects, stream) {
  const changed = objects.filter((file) => !file.part);
  const parts = [];
  for (const group of groups(changed, 80 * 1024 ** 2, Infinity, (f) => block + padded(f.bytes))) {
    const name = "objects-" + String(parts.length + 1).padStart(4, "0") + ".tar.age";
    const part = await encrypt(ctx, name, tar(group, stream));
    parts.push({ ...part, snapshot: ctx.snapshot });
    for (const file of group) {
      file.part = name;
      file.snapshot = ctx.snapshot;
    }
    console.error(
      JSON.stringify({ stage: "encrypted-part", parts: parts.length, bytes: part.bytes }),
    );
  }
  return parts;
}
