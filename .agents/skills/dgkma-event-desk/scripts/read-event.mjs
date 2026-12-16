// Imported inside ego-browser nodejs. No cookie export, persistence or writes.
const origin = "https://dgkma.org";
const types = new Set(["obituary", "wedding", "opening"]);

// Keep the same block boundaries as shared/contracts/post-document.ts.
const boundaries = new Set(["paragraph", "heading", "codeBlock", "hardBreak", "horizontalRule"]);

export function bodyText(doc) {
  if (doc?.type !== "doc" || !Array.isArray(doc.content)) return "";
  const parts = [];
  const walk = (node) => {
    if (boundaries.has(node.type)) parts.push("\n");
    if (node.type === "text") {
      if (typeof node.text !== "string") throw new TypeError();
      parts.push(node.text);
    }
    node.content?.forEach(walk);
  };
  walk(doc);
  return parts.join("").trim();
}

export function postId(url) {
  const match = typeof url === "string" && /^https:\/\/dgkma\.org\/p\/([1-9][0-9]*)\/?$/.exec(url);
  const id = match && Number(match[1]);
  return Number.isSafeInteger(id) && id <= 2147483647 ? id : null;
}

export function compareRevision(revision, previousRevision) {
  if (!Number.isSafeInteger(revision) || revision < 0) {
    return { error: "invalid_revision", actual: Number.isInteger(revision) ? revision : null };
  }
  if (previousRevision != null && revision < previousRevision) {
    return { error: "older_revision", previousRevision, revision };
  }
  return { revision, changed: previousRevision == null ? null : revision !== previousRevision };
}

export function projectPost(post, id, previousRevision) {
  if (!Number.isSafeInteger(id) || id <= 0 || post?.id !== id) {
    return { error: "post_mismatch", expected: id, actual: Number.isInteger(post?.id) ? post.id : null };
  }
  const { eventType, revision, isPublished, isHidden, title } = post;
  if (isPublished !== true || isHidden !== false) {
    return { error: "not_visible", published: isPublished === true, visible: isHidden === false };
  }
  if (!types.has(eventType)) return { error: "unsupported_event", hasType: eventType != null };
  const version = compareRevision(revision, previousRevision);
  if (version.error) return version;
  let text;
  try {
    text = bodyText(post.content);
  } catch {
    return { error: "invalid_document", revision };
  }
  if (!text || typeof title !== "string" || !title.trim()) {
    return { error: "missing_text", titlePresent: !!title, bodyLength: text.length };
  }
  return {
    id, postUrl: origin + "/p/" + id, eventType, ...version,
    isPublished, isHidden, isAuthor: typeof post.isAuthor === "boolean" ? post.isAuthor : null,
    // createComment checks publication and visibility for authenticated members.
    commentsConfirmed: true, title, text,
  };
}

export async function readEvent(page, url, previousRevision) {
  const id = postId(url);
  if (!id) return { error: "invalid_post_url", expected: "https://dgkma.org/p/<id>" };
  if (previousRevision != null && (!Number.isSafeInteger(previousRevision) || previousRevision < 0)) {
    return { error: "invalid_previous_revision", expected: "nonnegative integer" };
  }
  const endpoint = origin + "/api/posts/" + id;
  let step = "origin";
  try {
    // Use an inert public text page to establish the origin, not the home feed or editor.
    if (!(await page.url())?.startsWith(origin + "/")) await page.goto(origin + "/robots.txt");
    if (new URL(await page.url()).origin !== origin) return { error: "unexpected_origin" };
    step = "detail";
    const response = await page.fetch(endpoint, {
      method: "GET", credentials: "same-origin", mode: "same-origin", redirect: "error",
      cache: "no-store", headers: { Accept: "application/json" }, timeout: 10000,
    });
    if (response.status !== 200) return { error: "http", status: response.status };
    if (response.url !== endpoint) return { error: "unexpected_endpoint" };
    step = "decode";
    const post = typeof response.body === "string" ? JSON.parse(response.body) : response.body;
    return projectPost(post, id, previousRevision);
  } catch (err) {
    return { error: "lookup_failed", step, reason: err instanceof SyntaxError ? "invalid_json" : "unavailable" };
  }
}
