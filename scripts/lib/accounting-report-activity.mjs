import { constants } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import { userInfo } from "node:os";
import { join, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

const blockSize = 256 * 1024;
const maxHistory = 64 * 1024 * 1024;
const maxLine = 1024 * 1024;

function rolloutPath(root, threadId) {
  const db = new DatabaseSync(join(root, "state_5.sqlite"), { readOnly: true, timeout: 500 });
  try {
    return db.prepare("SELECT rollout_path FROM threads WHERE id = ?").get(threadId)?.rollout_path;
  } finally {
    db.close();
  }
}

async function readRange(file, position, length) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, position);
  if (bytesRead !== length) throw new Error("rollout_short_read");
  return buffer;
}

// Locate line boundaries in bytes. Never accumulate multi-megabyte compaction snapshots.
async function* recentEvents(file, size) {
  const floor = Math.max(0, size - maxHistory);
  let end = size;
  for (let pos = size; pos > floor;) {
    const length = Math.min(pos - floor, blockSize);
    pos -= length;
    const block = await readRange(file, pos, length);
    if (pos + length === size && block.at(-1) !== 10) throw new Error("rollout_in_progress");
    let index = length;
    while (index > 0) {
      index = block.lastIndexOf(10, index - 1);
      if (index < 0 && pos !== 0) break;
      const start = pos + index + 1;
      const bytes = end - start;
      end = start - 1;
      if (!bytes) continue;
      if (bytes > maxLine) {
        const prefix = await readRange(file, start, 256);
        if (
          /^\{"timestamp":"[^"]+",(?:"ordinal":\d+,)?"type":"(?:compacted|response_item)",/.test(
            prefix.toString(),
          )
        )
          continue;
        throw new Error("rollout_oversize_record");
      }
      const line =
        start + bytes <= pos + length
          ? block.subarray(index + 1, index + 1 + bytes)
          : await readRange(file, start, bytes);
      const row = JSON.parse(line.toString("utf8"));
      if (row.type === "event_msg") yield row;
    }
  }
  if (floor > 0) throw new Error("rollout_scan_limit");
}

// Only a native delivery event on the configured thread can bind a later response.
// Commands, CLI logs, manual copies and pre-migration reports must never count.
async function nativeReceipt(
  file,
  size,
  threadId,
  { prompt, reportStartedAt, date, startTime, notice },
) {
  const expected = `<codex_delegation>\n  <source_thread_id>${threadId}</source_thread_id>\n  <input>${prompt}</input>\n</codex_delegation>`;
  const endings = new Map();
  for await (const { timestamp, payload } of recentEvents(file, size)) {
    if (Date.parse(timestamp) < Date.parse(reportStartedAt)) break;
    const { type, turn_id: turnId, item } = payload;
    if (!turnId) continue;
    if (type === "task_complete" || type === "turn_aborted") {
      endings.set(turnId, {
        timestamp,
        text: type === "task_complete" ? payload.last_agent_message : "",
      });
    }
    if (
      type !== "item_completed" ||
      payload.thread_id !== threadId ||
      item?.type !== "FunctionCallOutput" ||
      item.namespace !== "codex_app" ||
      item.name !== "send_message_to_thread" ||
      item.kind !== "delegation" ||
      item.output !== expected
    )
      continue;
    const end = endings.get(turnId);
    const received = { receivedAt: timestamp };
    if (!end) return { ...received, state: "received" };
    const text = typeof end.text === "string" ? end.text.trim() : "";
    const lines = text.split(/\r?\n/);
    if (
      lines[0] !== `## ${date} 09시 동국한의동문회 자동화` ||
      !lines.some((line) => /^전체 결과/.test(line.replaceAll("*", ""))) ||
      !lines.some(
        (line) =>
          line.replaceAll("*", "").startsWith("실제 실행(KST)") &&
          line.match(/\d{2}:\d{2}:\d{2}/)?.[0] === startTime,
      ) ||
      (notice && text.split(notice).length !== 2)
    )
      return { ...received, state: "response_mismatch" };
    return { ...received, state: "reported", finishedAt: end.timestamp };
  }
  return { state: "claimed" };
}

export async function reportActivity(threadId, request) {
  const unknown = () => ({ state: "unknown" });
  if (
    typeof threadId !== "string" ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(threadId) ||
    !Number.isFinite(Date.parse(request.reportStartedAt))
  )
    return unknown();
  try {
    const root = await realpath(join(userInfo().homedir, ".codex"));
    const path = await realpath(rolloutPath(root, threadId));
    if (!path.startsWith(join(root, "sessions") + sep) || !path.endsWith(".jsonl"))
      return unknown();
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = await file.stat();
      if (!before.isFile() || !before.size) return unknown();
      const head = await readRange(file, 0, Math.min(before.size, blockSize));
      const newline = head.indexOf(10);
      if (newline < 0) return unknown();
      const meta = JSON.parse(head.toString("utf8", 0, newline));
      if (meta.type !== "session_meta" || meta.payload?.id !== threadId) return unknown();

      const result = await nativeReceipt(file, before.size, threadId, request);
      // An append or rotation during the scan must not confirm delivery.
      const after = await stat(path);
      if (
        after.dev !== before.dev ||
        after.ino !== before.ino ||
        after.size !== before.size ||
        after.mtimeMs !== before.mtimeMs
      )
        return unknown();
      return result;
    } finally {
      await file.close();
    }
  } catch {
    // Keep database errors, paths, identifiers and unparseable text out of the runner's logs.
    return unknown();
  }
}
