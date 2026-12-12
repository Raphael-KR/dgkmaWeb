import { isDeepStrictEqual } from "node:util";
import {
  postAttachmentPaths,
  uploadAttachmentPathSchema,
} from "../../shared/contracts/post-input.ts";
import {
  BAND_VIDEO_CATALOG_MAX_BYTES,
  bandAttachmentScope,
  bandContainerId,
  bandMediaPrefix,
  bandVideoScope,
  bandVideoSourceId,
} from "../../server/modules/content/band-media-paths.ts";
import {
  HERITAGE_CATALOG_MAX_BYTES,
  heritageCatalogSchema,
} from "../../server/modules/heritage/catalog-schema.ts";
import {
  attachmentSpec,
  photoSpec,
  promotionObject,
  promotionStore,
  readVideoCatalog,
} from "./community-promotion-files.mjs";
import { visitBandFiles } from "./band-development-manifest.mjs";
import { check, sha256 } from "./production-backup-archive.mjs";

const environment = "production";
const media = bandMediaPrefix(environment);
const heritage = "heritage/production";
const catalogKey = heritage + "/catalog.json";

export function productionStore(shared) {
  const explicit = process.env.PROD_PRIVATE_OBJECT_DIR;
  const dir = explicit || (shared && process.env.PRIVATE_OBJECT_DIR);
  check(
    dir && /^\/?[^/]+\/.+/.test(dir) && !dir.split("/").some((part) => part === ".."),
    "production-private-dir",
  );
  const store = promotionStore({ environment, privateDir: () => dir.replace(/\/$/, "") });
  // Never match a generation from another bucket when reusing encrypted parts.
  return { ...store, identity: sha256(store.bucket.name + "/" + store.prefix) };
}

function reference(files, key, kind, ref, expected = {}) {
  const file = files.get(key) ?? { key, kind, refs: [], entry: sha256(key) };
  check(file.kind === kind, "conflicting-object-kind");
  for (const [field, value] of Object.entries(expected)) {
    check(file[field] == null || file[field] === value, "conflicting-object-reference");
    file[field] = value;
  }
  file.refs.push(ref);
  files.set(key, file);
}

// Read all posts (drafts and hidden posts included), all comment attachments,
// and any application-owned profile or receipt file. Never fetch third-party URLs.
export async function readReferences(client, store) {
  const files = new Map();
  const band = new Map();
  function add(path, ref, expected) {
    const spec = uploadAttachmentPathSchema.safeParse(path).success
      ? { key: path.slice("/objects/".length), kind: "attachment" }
      : attachmentSpec(path, true);
    const key = promotionObject(store, spec.key).name.slice(store.prefix.length);
    reference(files, key, spec.kind, ref, expected);
  }
  const posts = await client.query(
    "SELECT id, content, image_urls, import_data FROM public.posts ORDER BY id",
  );
  for (const post of posts.rows) {
    const paths = postAttachmentPaths({ content: post.content, imageUrls: post.image_urls });
    for (const path of paths) add(path, { post: post.id });
    const source = post.import_data;
    if (source?.platform === "band") {
      check(
        source.containerId === bandContainerId &&
          bandVideoSourceId.safeParse(source.sourceId).success,
        "unknown-band-source",
      );
      check(!band.has(source.sourceId), "duplicate-band-source");
      band.set(source.sourceId, post.id);
    }
  }
  const comments = await client.query(
    "SELECT id, post_id, attachment FROM public.comments WHERE attachment IS NOT NULL ORDER BY id",
  );
  for (const comment of comments.rows) {
    const list = Array.isArray(comment.attachment) ? comment.attachment : [comment.attachment];
    for (const item of list) {
      add(
        item.objectPath,
        { post: comment.post_id, comment: comment.id },
        {
          contentType: item.contentType,
          bytes: item.size,
        },
      );
    }
  }
  const links = await client.query(`SELECT 'user' AS kind, id::text, profile_image AS path
      FROM public.users WHERE profile_image LIKE '/objects/%'
    UNION ALL SELECT 'payment', id::text, receipt_url
      FROM public.payments WHERE receipt_url LIKE '/objects/%'
    UNION ALL SELECT 'pending', id::text, user_data->>'profileImage'
      FROM public.pending_registrations WHERE user_data->>'profileImage' LIKE '/objects/%'
    ORDER BY 1,2`);
  for (const row of links.rows) add(row.path, { [row.kind]: row.id });
  return { files, band };
}

async function list(store, prefix, visit) {
  for await (const object of store.bucket.getFilesStream({ prefix: store.prefix + prefix })) {
    visit(object.name.slice(store.prefix.length), object.metadata);
  }
}

export function objectStream(store, file) {
  return store.bucket
    .file(store.prefix + file.key, { generation: file.generation })
    .createReadStream({ decompress: false });
}

async function describe(store, file, meta) {
  if (!meta?.generation || !meta.contentType || !meta.metageneration || !meta.size) {
    [meta] = await store.bucket.file(store.prefix + file.key).getMetadata();
  }
  const bytes = Number(meta.size);
  const scope =
    file.kind === "band-attachment"
      ? bandAttachmentScope(environment)
      : ["band-video", "band-catalog"].includes(file.kind)
        ? bandVideoScope(environment)
        : undefined;
  check(
    Number.isSafeInteger(bytes) &&
      bytes > 0 &&
      meta.generation &&
      meta.metageneration &&
      (!meta.contentEncoding || meta.contentEncoding === "identity") &&
      (file.bytes == null || bytes === file.bytes) &&
      (!file.contentType || file.contentType === meta.contentType) &&
      (!scope || meta.metadata?.importScope === scope),
    "storage-metadata-" + file.kind,
  );
  Object.assign(file, {
    bytes,
    generation: String(meta.generation),
    metageneration: String(meta.metageneration),
    updated: meta.updated,
    contentType: meta.contentType,
    cacheControl: meta.cacheControl,
    contentDisposition: meta.contentDisposition,
    metadata: meta.metadata,
  });
}

async function catalogBytes(store, file, max) {
  check(file.bytes <= max, "catalog-size");
  const chunks = [];
  let size = 0;
  for await (const chunk of objectStream(store, file)) {
    size += chunk.length;
    check(size <= file.bytes, "catalog-overflow");
    chunks.push(chunk);
  }
  check(size === file.bytes, "catalog-length");
  const data = Buffer.concat(chunks);
  file.sha256 = sha256(data);
  return data;
}

async function videoCatalogs(store, band) {
  const found = new Map();
  const prefix = media + "/posts/";
  await list(store, prefix, (key, meta) => {
    const id = /^([0-9]{1,20})\.json$/.exec(key.slice(prefix.length))?.[1];
    if (band.has(id))
      reference(
        found,
        key,
        "band-catalog",
        { post: band.get(id) },
        {
          contentType: "application/json",
          listing: meta,
        },
      );
  });
  const catalogs = [...found.values()].sort((a, b) => a.key.localeCompare(b.key));
  await visitBandFiles(catalogs, async (file) => {
    await describe(store, file, file.listing);
    delete file.listing;
    const data = await catalogBytes(store, file, BAND_VIDEO_CATALOG_MAX_BYTES);
    file.videos = readVideoCatalog(data, file.key).videos;
  });
  return catalogs;
}

export async function inventory(store, refs) {
  const files = structuredClone(refs.files);
  reference(files, catalogKey, "album-catalog", { heritage: true });
  const index = files.get(catalogKey);
  await describe(store, index);
  const data = await catalogBytes(store, index, HERITAGE_CATALOG_MAX_BYTES);
  const catalog = heritageCatalogSchema.parse(JSON.parse(data.toString("utf8")));
  check(catalog.photos.length && catalog.albums.length, "empty-heritage-catalog");
  for (const photo of catalog.photos) {
    const key = promotionObject(store, photoSpec(photo.file).key).name.slice(store.prefix.length);
    reference(files, key, "photo", { photo: photo.id }, { sha256: photo.file.split(".")[0] });
  }
  const videos = await videoCatalogs(store, refs.band);
  check(!refs.band.size || videos.length, "empty-band-catalogs");
  for (const file of videos) {
    files.set(file.key, file);
    for (const video of file.videos) {
      reference(
        files,
        media + "/videos/" + video.sha256 + ".mp4",
        "band-video",
        { ...file.refs[0], video: video.sourceId },
        { sha256: video.sha256, bytes: video.size, contentType: video.contentType },
      );
    }
    delete file.videos;
  }
  // Fetch only the prefixes used by production. The shared uploads folder
  // can contain unrelated files, so include only those linked in this DB.
  const remaining = [...files.values()].filter((file) => !file.generation);
  const prefixes = new Set(remaining.map(({ key }) => key.slice(0, key.lastIndexOf("/") + 1)));
  for (const prefix of prefixes) {
    await list(store, prefix, (key, metadata) => {
      if (files.has(key)) files.get(key).listing = metadata;
    });
  }
  await visitBandFiles(remaining, async (file) => {
    await describe(store, file, file.listing);
    delete file.listing;
  });
  return [...files.values()].sort((a, b) => a.key.localeCompare(b.key));
}

export function verifyUnchanged(before, after) {
  check(before.length === after.length, "storage-list-changed");
  for (const [index, current] of after.entries()) {
    const { sha256: digest, snapshot: _snapshot, part: _part, ...initial } = before[index];
    const { sha256: expected, ...now } = current;
    check(
      (!expected || expected === digest) && isDeepStrictEqual(initial, now),
      "storage-version-changed",
    );
  }
}
