// Run from the development workspace only with explicit production authorization.
// No Drive credentials, private age key, database URL arguments or plaintext files.
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import pg from "pg";
import { readLedgerReview } from "../server/modules/dues/ledger-review.ts";
import {
  BackupFailure,
  check,
  dumpDatabase,
  encrypt,
  packObjects,
  readBackupSchema,
  sha256,
} from "./lib/production-backup-archive.mjs";
import {
  inventory,
  objectStream,
  productionStore,
  readReferences,
  verifyUnchanged,
} from "./lib/production-backup-objects.mjs";

const format = "dgkma-production-v1";
const digest = /^[a-f0-9]{64}$/;
const partName = /^objects-\d{4,}\.tar\.age$/;
const snapshotId = /^[a-f0-9-]{36}$/;
let stage = "arguments";

async function options() {
  const { values } = parseArgs({
    options: {
      production: { type: "boolean" },
      "shared-private-dir": { type: "boolean" },
      "recipient-file": { type: "string" },
      "previous-fd": { type: "string" },
      output: { type: "string" },
      version: { type: "string" },
      commit: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(
      "node --import tsx scripts/backup-production.mjs --production --recipient-file <private-dir>/recipient.txt --output <private-dir>/snapshot --version X.Y.Z --commit <40-hex> [--shared-private-dir] [--previous-fd 0]",
    );
    return;
  }
  const { output, version, commit } = values;
  check(
    values.production &&
      process.env.REPL_ID === "dc5e5541-525b-4ad6-b914-2d2db70cb4a9" &&
      process.env.REPLIT_DEPLOYMENT !== "1",
    "explicit-production-from-project-workspace-required",
  );
  check(/^\d+\.\d+\.\d+$/.test(version) && /^[a-f0-9]{40}$/.test(commit), "release-identity");
  const dir = dirname(output);
  const recipientFile = values["recipient-file"];
  check(
    resolve(output) === output &&
      basename(output) === "snapshot" &&
      ["/tmp", homedir(), "/home/runner/workspace/tmp"].includes(dirname(dir)) &&
      /^dgkma-backup-[A-Za-z0-9_-]{6,}$/.test(basename(dir)) &&
      (await realpath(dir)) === dir &&
      recipientFile === join(dir, "recipient.txt"),
    "private-backup-directory",
  );
  const root = await lstat(dir);
  const file = await lstat(recipientFile);
  check(
    root.isDirectory() &&
      file.isFile() &&
      file.nlink === 1 &&
      [root, file].every((item) => item.uid === process.getuid() && !(item.mode & 0o077)) &&
      file.size <= 2048,
    "private-backup-permissions",
  );
  const recipient = (await readFile(recipientFile, "utf8")).trim();
  check(
    /^age1pq1[023456789acdefghjklmnpqrstuvwxyz]{1952}$/.test(recipient),
    "age-public-recipient",
  );
  const previous = values["previous-fd"];
  check(previous === undefined || /^(0|[3-9]|[1-9]\d+)$/.test(previous), "previous-manifest-fd");
  return {
    output,
    recipient,
    version,
    commit,
    previousFd: previous === undefined ? undefined : Number(previous),
    shared: values["shared-private-dir"],
    snapshot: randomUUID(),
  };
}

// The caller first verifies the previous Drive receipt and decrypts its manifest
// on the key holder's Mac. Never persist this stream in the workspace.
async function loadPrevious(ctx, store) {
  if (ctx.previousFd === undefined) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of createReadStream(null, { fd: ctx.previousFd, autoClose: false })) {
    size += chunk.length;
    check(size <= 64 * 1024 ** 2, "previous-manifest-limit");
    chunks.push(chunk);
  }
  const old = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  check(
    old.format === format &&
      snapshotId.test(old.snapshot) &&
      old.storage === store.identity &&
      old.recipientSha256 === sha256(ctx.recipient) &&
      Array.isArray(old.objects) &&
      old.objects.length &&
      Array.isArray(old.parts) &&
      old.parts.length,
    "previous-manifest-mismatch",
  );
  return old;
}

function reuseParts(objects, old) {
  if (!old) return [];
  const byPath = new Map(old.objects.map((file) => [file.key, file]));
  const indexes = new Map(old.parts.map((part) => [part.snapshot + "/" + part.name, part]));
  const keep = new Set();
  check(
    byPath.size === old.objects.length && indexes.size === old.parts.length,
    "previous-duplicates",
  );
  for (const file of objects) {
    const prior = byPath.get(file.key);
    if (
      !prior ||
      prior.generation !== file.generation ||
      prior.metageneration !== file.metageneration
    )
      continue;
    const id = prior.snapshot + "/" + prior.part;
    const part = indexes.get(id);
    check(
      part &&
        snapshotId.test(prior.snapshot) &&
        partName.test(prior.part) &&
        digest.test(part.sha256) &&
        Number.isSafeInteger(part.bytes) &&
        part.bytes > 0 &&
        prior.bytes === file.bytes &&
        prior.entry === file.entry &&
        digest.test(prior.sha256) &&
        (!file.sha256 || file.sha256 === prior.sha256),
      "unverified-previous-part",
    );
    Object.assign(file, { snapshot: prior.snapshot, part: prior.part, sha256: prior.sha256 });
    keep.add(id);
  }
  return [...keep].map((id) => indexes.get(id));
}

// Use exactly one production endpoint for the snapshot issuer and pg_dump.
// Do not let node-postgres or libpq substitute development PG* parameters.
function credentials() {
  const secret = process.env.PROD_BACKUP_DATABASE_URL;
  check(secret, "missing-production-database-secret");
  const url = new URL(secret);
  check(
    ["postgres:", "postgresql:"].includes(url.protocol) &&
      url.hostname &&
      url.hostname !== process.env.PGHOST &&
      url.username === "dgkma_backup" &&
      url.password &&
      url.pathname === "/neondb",
    "production-database-target",
  );
  return {
    host: url.hostname,
    port: Number(url.port || 5432),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: "neondb",
    connectionTimeoutMillis: 15_000,
    ssl: { rejectUnauthorized: true },
  };
}

async function readOnly(db, callback) {
  const client = new pg.Client(db);
  // Do not let a socket error outside a query log connection information.
  let disconnected = false;
  client.on("error", () => {
    disconnected = true;
  });
  try {
    await client.connect();
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const {
      rows: [info],
    } = await client.query(`SELECT current_database() AS name,
      current_user = 'dgkma_backup' AND session_user = 'dgkma_backup'
        AND NOT pg_catalog.has_any_column_privilege('public.session', 'SELECT')
        AND NOT pg_catalog.has_any_column_privilege('public.kakao_oauth_states', 'SELECT')
        AS restricted,
      current_setting('transaction_read_only') AS mode,
      current_setting('server_version') AS version, transaction_timestamp() AS at`);
    check(
      info.name === "neondb" && info.mode === "on" && info.restricted,
      "database-read-only-check",
    );
    const result = await callback(client, info);
    check(!disconnected, "database-connection-lost");
    await client.query("COMMIT");
    return result;
  } finally {
    await client.end();
  }
}

async function capture(ctx, db, store) {
  return readOnly(db, async (client, info) => {
    stage = "database-inventory";
    const {
      rows: [counts],
    } = await client.query(`SELECT
      (SELECT count(*)::int FROM public.users) AS users,
      (SELECT count(*)::int FROM public.posts) AS posts,
      (SELECT count(*)::int FROM public.comments) AS comments,
      (SELECT count(*)::int FROM public.payments) AS payments`);
    check(counts.users && counts.posts && counts.comments, "empty-production-database");
    const through = await readLedgerReview(client);
    const schema = await readBackupSchema(client);
    const refs = await readReferences(client, store);
    stage = "database-export-snapshot";
    const {
      rows: [{ snapshot }],
    } = await client.query("SELECT pg_export_snapshot() AS snapshot");
    stage = "database-encryption";
    const file = await dumpDatabase(ctx, db, snapshot);
    return {
      refs,
      database: {
        ...info,
        counts,
        through,
        file,
        schema: "public",
        ...schema,
      },
    };
  });
}

async function main() {
  process.umask(0o077);
  const ctx = await options();
  if (!ctx) return;
  stage = "target";
  const store = productionStore(ctx.shared);
  const db = credentials();
  stage = "previous-manifest";
  const old = await loadPrevious(ctx, store);
  stage = "new-output";
  await mkdir(ctx.output, { mode: 0o700 });
  stage = "database-connection";
  const { database, refs } = await capture(ctx, db, store);
  stage = "inventory";
  const objects = await inventory(store, refs);
  const reused = reuseParts(objects, old);
  const changed = objects.filter((f) => !f.part);
  const totals = {
    objects: objects.length,
    newObjects: changed.length,
    newBytes: changed.reduce((sum, item) => sum + item.bytes, 0),
    reusedParts: reused.length,
  };
  console.error(JSON.stringify({ stage, ...totals }));
  stage = "object-encryption";
  const added = await packObjects(ctx, objects, (file) => objectStream(store, file));
  stage = "storage-readback";
  verifyUnchanged(objects, await inventory(store, refs));
  stage = "database-readback";
  const current = await readOnly(db, (client) => readReferences(client, store));
  check(isDeepStrictEqual(refs, current), "database-attachments-changed");
  stage = "manifest";
  const counts = {};
  for (const file of objects) {
    check(file.part && file.snapshot && digest.test(file.sha256), "incomplete-object");
    counts[file.kind] = (counts[file.kind] ?? 0) + 1;
  }
  const manifest = {
    format,
    snapshot: ctx.snapshot,
    createdAt: new Date().toISOString(),
    previous: old?.snapshot ?? null,
    release: { version: ctx.version, commit: ctx.commit },
    recipientSha256: sha256(ctx.recipient),
    storage: store.identity,
    database,
    counts,
    parts: [...reused, ...added],
    objects,
  };
  const index = await encrypt(ctx, "manifest.json.age", [Buffer.from(JSON.stringify(manifest))]);
  stage = "receipt";
  // Publish the completion marker only after all encrypted outputs and rereads
  // succeed. A directory without receipt.json must never become a recovery point.
  const receipt = {
    format,
    snapshot: ctx.snapshot,
    at: database.at,
    ...totals,
    files: [database.file, ...added, index],
    dependencies: reused,
  };
  const data = JSON.stringify(receipt) + "\n";
  const tmp = join(ctx.output, ".receipt");
  await writeFile(tmp, data, { flag: "wx", mode: 0o600 });
  await rename(tmp, join(ctx.output, "receipt.json"));
  console.log(
    JSON.stringify({
      snapshot: ctx.snapshot,
      at: database.at,
      ...totals,
      counts,
      encryptedFiles: receipt.files.length,
      receiptSha256: sha256(data),
    }),
  );
}

main().catch((error) => {
  const reason = error instanceof BackupFailure ? error.message : "operation-failed";
  const code = String(error?.code ?? "");
  const status =
    /^(?:[1-5]\d{2}|[0-9A-Z]{5}|ENOENT|EPIPE|EACCES|EEXIST|ENOSPC|ECONNRESET|ETIMEDOUT)$/.test(code)
      ? code
      : undefined;
  console.error(JSON.stringify({ stage, reason, status }));
  process.exitCode = 1;
});
