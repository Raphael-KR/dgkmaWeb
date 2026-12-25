// Development only. Keep the public files and the private catalog authoritative
// until the separately approved change of reader. Do not overwrite either side.
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { Client } from "pg";
import { z } from "zod";
import { objectStorageClient } from "../../server/integrations/object-storage/objectStorage";
import {
  HERITAGE_CATALOG_MAX_BYTES,
  heritageCatalogSchema,
  type StoredHeritageCatalog,
} from "../../server/modules/heritage/catalog-schema";
import { bandContainerId } from "../../server/modules/content/band-media-paths";
import donationStatuses from "../../shared/heritage/donation-statuses.json";

const mode = process.argv[2] ?? "--preview";
const albumPrefix = `band-${bandContainerId}-post-`;
const root = new URL("../../", import.meta.url);
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
let stage = "arguments";
let committed = false;

class ImportError extends Error {}
function check(value: unknown, reason: string): asserts value {
  if (!value) throw new ImportError(reason);
}

// Fail closed if a new source field has not yet been classified for publication.
const id = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const text = z.string().refine((value) => value.trim().length > 0);
const ids = z.array(id).refine((list) => list.length === new Set(list).size);
const date = z
  .string()
  .regex(/^\d{4}(-\d\d){0,2}$/)
  .refine((value) => {
    const [year, month = 1, day = 1] = value.split("-").map(Number);
    const d = new Date(Date.UTC(year, month - 1, day));
    return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
  });
const dated = {
  id,
  date,
  title: text,
  albumIds: ids.optional(),
  sources: z
    .array(
      z
        .object({
          label: text,
          url: z
            .string()
            .url()
            .refine((value) => {
              const url = new URL(value);
              return url.protocol === "https:" && !url.username && !url.password;
            }),
        })
        .strict(),
    )
    .optional(),
};
const timelineSchema = z
  .object({
    ...dated,
    description: text.optional(),
    highlight: z.boolean().optional(),
    presidentTerm: z.number().int().positive().optional(),
    documentIds: ids.optional(),
    donations: z
      .array(
        z
          .object({
            donor: text.optional(),
            purpose: text.optional(),
            amountWon: z.number().int().safe().positive(),
            status: text.refine((value) => donationStatuses.includes(value)),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();
const awardSchema = z
  .object({
    ...dated,
    kind: z.enum(["award", "achievement"]).optional(),
    issuer: z.enum(["동문회", "총동문회", "모교"]).optional(),
    citation: text.optional(),
    recipient: z
      .object({
        name: text,
        admissionYear: z.number().int().positive().optional(),
        graduationClass: z.number().int().positive().optional(),
      })
      .strict(),
  })
  .strict()
  .refine((record) => (record.kind === "achievement") === (record.issuer === undefined));
const documentSchema = z
  .object({
    id,
    title: text,
    src: z.string().regex(/^\/documents\/heritage\/[A-Za-z0-9_-]+\.(pdf|txt|docx|hwpx|png|jpe?g)$/),
  })
  .strict();

const refs = {
  timeline: "shared/heritage/timeline.json",
  award: "shared/heritage/awards.json",
  document: "shared/heritage/documents.json",
  album: "catalog.json",
  photo: "catalog.json",
} as const;
type Kind = keyof typeof refs;
type Row = {
  kind: Kind;
  source_id: string;
  display_order: number;
  source_ref: string;
  payload: object;
  document_sha256?: string | null;
  file_bytes?: string | null;
  file_type?: string | null;
  file_generation?: string | null;
};

function row(kind: Kind, { id, ...payload }: { id: string }, index: number): Row {
  return { kind, source_id: id, display_order: index + 1, source_ref: refs[kind], payload };
}

async function publicInput() {
  stage = "public-records";
  const read = async (kind: "timeline" | "award" | "document") =>
    JSON.parse(await readFile(new URL(refs[kind], root), "utf8"));
  const timeline = z
    .array(timelineSchema)
    .nonempty()
    .parse(await read("timeline"));
  const awards = z
    .array(awardSchema)
    .nonempty()
    .parse(await read("award"));
  const documents = z
    .array(documentSchema)
    .nonempty()
    .parse(await read("document"));
  const records: Row[] = [
    ...timeline.map((v, i) => ({ ...row("timeline", v, i), document_sha256: null })),
    ...awards.map((v, i) => ({ ...row("award", v, i), document_sha256: null })),
  ];
  stage = "public-document-files";
  const paths = new Set<string>();
  for (const [index, doc] of documents.entries()) {
    const path = fileURLToPath(new URL("client/public" + doc.src, root));
    check((await realpath(path)) === path && !paths.has(path), "document-path");
    paths.add(path);
    const data = await readFile(path);
    check(data.length > 0, "empty-document");
    records.push({ ...row("document", doc, index), document_sha256: sha(data) });
  }
  return { records, timeline, awards, documents };
}

async function privateInput() {
  stage = "development-catalog";
  const dir = process.env.PRIVATE_OBJECT_DIR?.replace(/^\//, "").replace(/\/$/, "");
  check(
    dir &&
      dir.includes("/") &&
      dir.split("/").every((part) => part && part !== ".." && part !== "."),
    "development-storage",
  );
  const [name, ...folder] = dir.split("/");
  const bucket = objectStorageClient.bucket(name);
  const prefix = folder.join("/") + "/heritage/development/";
  const file = bucket.file(prefix + "catalog.json");
  const [meta] = await file.getMetadata();
  check(
    meta.generation && Number(meta.size) > 0 && Number(meta.size) <= HERITAGE_CATALOG_MAX_BYTES,
    "catalog-metadata",
  );
  const [data] = await bucket.file(file.name, { generation: meta.generation }).download();
  check(data.length === Number(meta.size), "catalog-length");
  // Validate via the server's schema, but keep the exact source text, including whitespace.
  const catalog: StoredHeritageCatalog = JSON.parse(data.toString("utf8"));
  heritageCatalogSchema.parse(catalog);
  check(catalog.albums.length && catalog.photos.length, "empty-catalog");
  stage = "development-photo-metadata";
  const wanted = new Set(catalog.photos.map((photo) => photo.file));
  const metadata = new Map<
    string,
    { file_bytes: string; file_type: string; file_generation: string }
  >();
  const photosPrefix = prefix + "photos/";
  for await (const object of bucket.getFilesStream({ prefix: photosPrefix })) {
    const key = object.name.slice(photosPrefix.length);
    if (!wanted.has(key)) continue;
    const details = object.metadata;
    const ext = key.split(".")[1];
    const mime = "image/" + (ext === "jpg" ? "jpeg" : ext);
    check(
      !metadata.has(key) &&
        details.generation &&
        details.contentType === mime &&
        Number.isSafeInteger(Number(details.size)) &&
        Number(details.size) > 0,
      "photo-metadata",
    );
    metadata.set(key, {
      file_bytes: String(details.size),
      file_type: mime,
      file_generation: String(details.generation),
    });
  }
  check(metadata.size === wanted.size, "missing-photo");
  const albums: Row[] = [
    ...catalog.albums.map((v, i) => ({
      ...row("album", v, i),
      file_bytes: null,
      file_type: null,
      file_generation: null,
    })),
    ...catalog.photos.map((v, i) => ({ ...row("photo", v, i), ...metadata.get(v.file)! })),
  ];
  const [end] = await file.getMetadata();
  check(end.generation === meta.generation, "catalog-changed");
  return { albums, catalog, generation: String(meta.generation), fileCount: wanted.size };
}

async function inputs() {
  const pub = await publicInput();
  const priv = await privateInput();
  const albumIds = new Set(priv.catalog.albums.map((item) => item.id));
  for (const item of [...pub.timeline, ...pub.awards]) {
    check(item.albumIds?.every((key) => albumIds.has(key)) ?? true, "public-album-reference");
  }
  for (const rows of [pub.records, priv.albums]) {
    check(
      new Set(rows.map((r) => r.kind + ":" + r.source_id)).size === rows.length,
      "duplicate-id",
    );
  }
  return { ...pub, ...priv };
}

type Input = Awaited<ReturnType<typeof inputs>>;

async function verifyLinks(client: Client, input: Input) {
  stage = "database-references";
  const chairs = await client.query<{ term: number; document_ids: string[] }>(
    "SELECT term, document_ids FROM public.officer_presidents",
  );
  const terms = new Set(chairs.rows.map((v) => v.term));
  const documents = new Set(input.documents.map((v) => v.id));
  check(
    terms.size && chairs.rows.every((r) => r.document_ids.every((key) => documents.has(key))),
    "officer-document-reference",
  );
  for (const record of input.timeline) {
    check(!record.presidentTerm || terms.has(record.presidentTerm), "president-term");
    check(
      record.documentIds?.every((key) => documents.has(key)) ?? true,
      "timeline-document-reference",
    );
  }
  const linked = input.catalog.albums
    .filter((a) => a.id.startsWith(albumPrefix))
    .map((a) => a.id.slice(albumPrefix.length));
  const posts = await client.query<{ id: string }>(
    `SELECT import_data->>'sourceId' AS id FROM public.posts
      WHERE import_data->>'platform' = 'band' AND import_data->>'containerId' = $1
        AND import_data->>'sourceId' = ANY($2::text[])`,
    [bandContainerId, linked],
  );
  check(
    posts.rows.length === linked.length &&
      new Set(posts.rows.map((v) => v.id)).size === linked.length,
    "band-post-reference",
  );
  return linked.length;
}

const columns = {
  heritage_records: "kind, source_id, display_order, source_ref, payload, document_sha256",
  heritage_albums:
    "kind, source_id, display_order, source_ref, payload, file_bytes, file_type, file_generation",
} as const;
type Table = keyof typeof columns;

async function compare(client: Client, table: Table, expected: Row[]) {
  const { rows } = await client.query<Row>(`SELECT ${columns[table]} FROM public.${table}`);
  const key = (v: Row) => v.kind + ":" + v.source_id;
  const byId = new Map(expected.map((v) => [key(v), v]));
  let conflicts = 0;
  for (const actual of rows) {
    if (!isDeepStrictEqual(actual, byId.get(key(actual)))) conflicts++;
    byId.delete(key(actual));
  }
  return { existing: rows.length, conflicts, missing: [...byId.values()] };
}

async function insert(client: Client, table: Table, rows: Row[]) {
  if (!rows.length) return;
  const fields = columns[table];
  const result = await client.query(
    `INSERT INTO public.${table} (${fields})
      SELECT ${fields} FROM jsonb_populate_recordset(NULL::public.${table}, $1::jsonb)`,
    [JSON.stringify(rows)],
  );
  check(result.rowCount === rows.length, "insert-count");
}

async function run(action: string) {
  const write = action === "--apply";
  stage = "development-connection";
  const client = new Client({
    application_name: "heritage-development",
    connectionTimeoutMillis: 10000,
    statement_timeout: 60000,
    options: write ? "-c lock_timeout=8s" : "-c default_transaction_read_only=on",
  });
  let disconnected = false;
  client.on("error", () => {
    disconnected = true;
  });
  await client.connect();
  try {
    const target = await client.query("SELECT current_database() AS name");
    check(target.rows[0].name === "heliumdb", "development-only");
    const input = await inputs();
    stage = "database-comparison";
    await client.query(write ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    if (write) {
      await client.query(
        "LOCK TABLE public.heritage_records, public.heritage_albums IN SHARE ROW EXCLUSIVE MODE",
      );
    }
    const linkedPosts = await verifyLinks(client, input);
    stage = "database-comparison";
    const records = await compare(client, "heritage_records", input.records);
    const albums = await compare(client, "heritage_albums", input.albums);
    const missing = records.missing.length + albums.missing.length;
    const conflicts = records.conflicts + albums.conflicts;
    console.log(
      JSON.stringify({
        mode: action,
        timeline: input.timeline.length,
        donations: input.timeline.reduce((sum, v) => sum + (v.donations?.length ?? 0), 0),
        awards: input.awards.length,
        documents: input.documents.length,
        albums: input.catalog.albums.length,
        photos: input.catalog.photos.length,
        photoFiles: input.fileCount,
        linkedPosts,
        photoLinks: input.catalog.albums.reduce((sum, v) => sum + v.photoIds.length, 0),
        existing: records.existing + albums.existing,
        missing,
        conflicts,
      }),
    );
    check(!conflicts, "diverged-or-unexpected-row");
    if (action === "--verify") check(!missing, "incomplete");
    if (write) {
      stage = "insert";
      await insert(client, "heritage_records", records.missing);
      await insert(client, "heritage_albums", albums.missing);
      check(isDeepStrictEqual(await inputs(), input), "source-changed");
      await verifyLinks(client, input);
      stage = "before-commit";
      for (const [table, rows] of [
        ["heritage_records", input.records],
        ["heritage_albums", input.albums],
      ] as const) {
        const result = await compare(client, table, rows);
        check(!result.conflicts && !result.missing.length, "readback-mismatch");
      }
    }
    check(!disconnected, "connection-lost");
    stage = "commit";
    await client.query("COMMIT");
    if (write) committed = true;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

async function main() {
  check(
    process.argv.length <= 3 && ["--preview", "--apply", "--verify"].includes(mode),
    "invalid-mode",
  );
  const { REPL_ID, REPLIT_DEPLOYMENT, PGHOST, PGUSER, PGDATABASE } = process.env;
  check(
    REPL_ID === "dc5e5541-525b-4ad6-b914-2d2db70cb4a9" &&
      REPLIT_DEPLOYMENT !== "1" &&
      PGDATABASE === "heliumdb" &&
      PGHOST &&
      PGUSER,
    "development-target-required",
  );
  await run(mode);
  if (committed) await run("--verify");
  console.log(JSON.stringify({ mode, committed, complete: true }));
}

main().catch((error) => {
  const reason = error instanceof ImportError ? error.message : "operation-failed";
  const code = String(error?.code ?? "");
  const status = /^[0-9A-Z]{5}$|^(?:[1-5]\d\d|ENOENT|ETIMEDOUT)$/.test(code) ? code : undefined;
  console.error(JSON.stringify({ stage, reason, status, committed }));
  process.exitCode = 1;
});
