import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { remotePosting } from "./rights-remote.mjs";
import { home, readJson } from "./rights-onboarding-files.mjs";

const jobId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const same = (a, b) => a && b && a.at === b.at && a.balance === b.balance && a.amount === b.amount;
const modes = new Set(["preview", "apply", "verify"]);

// The installed app and project use the same reserved window. Read it only.
async function readWindow(id, part) {
  return readJson(join(home, "ibk-daily", id + "." + part + ".json"));
}

export async function handoffPosting(channel, envelope, read = readWindow, send = remotePosting) {
  const { request, mode, confirmation, target, space } = envelope;
  if (
    target !== "development-db" ||
    !modes.has(mode) ||
    request?.channel !== channel ||
    !jobId.test(request?.requestId) ||
    !["manual", "scheduled"].includes(channel) ||
    (mode === "apply" ? !/^[a-f0-9]{64}$/.test(confirmation) : confirmation != null)
  )
    throw Error("invalid_handoff");
  if (channel === "scheduled") {
    const { inquiry, requestId } = request;
    if (
      request.operation !== "post" ||
      request.actor !== "ibk-daily" ||
      request.classifications !== undefined ||
      inquiry?.account !== "기업" ||
      !inquiry?.complete ||
      !inquiry?.throughCheckpoint ||
      !inquiry?.queriedAt ||
      !/^[1-9]\d*$/.test(space)
    )
      throw Error("invalid_scheduled_input");
    const opening = await read(requestId, "opening");
    const window = await read(requestId, "window");
    if (
      opening.space !== space ||
      window.queriedAt !== inquiry.queriedAt ||
      !same(opening.from, inquiry.checkpoint) ||
      !same(window.from, inquiry.checkpoint) ||
      !same(window.to, inquiry.last) ||
      window.newCount !== inquiry.transactions.length - 1
    )
      throw Error("wrong_scheduled_window");
  }
  // The IBK snapshot also contains counterparty accounts and unrelated
  // screen data. Only bank facts and the two approved text fields can leave the Mac.
  let packet = request;
  if (request.inquiry) {
    const pick = (record, keys) =>
      Object.fromEntries(keys.filter((k) => Object.hasOwn(record, k)).map((k) => [k, record[k]]));
    const input = request.inquiry;
    const pointKeys = ["at", "amount", "balance", "reference"];
    const inquiry = {
      ...pick(input, [
        "account",
        "from",
        "to",
        "count",
        "queriedAt",
        "throughCheckpoint",
        "complete",
        "currentBalance",
      ]),
      issues: input.issues?.length ? ["review"] : [],
      checkpoint: pick(input.checkpoint, pointKeys),
      last: pick(input.last, pointKeys),
      transactions: input.transactions.map((r) =>
        pick(r, ["at", "reference", "balance", "credit", "debit", "description", "bankMemo"]),
      ),
    };
    packet = { ...request, inquiry };
  }
  const result = await send({ request: packet, mode, confirmation, target });
  if (
    result?.target !== target ||
    ![
      "preview",
      "matched",
      "applied",
      "verified",
      "not_recorded",
      "superseded",
      "blocked",
    ].includes(result.status)
  )
    throw Error("unconfirmed");
  return result;
}

export async function postingStdin(channel) {
  // The connector uses an echo-disabled PTY. Raw rows are never command arguments.
  const lines = createInterface({ input: process.stdin, terminal: false });
  console.log("READY");
  try {
    const { value } = await lines[Symbol.asyncIterator]().next();
    if (!value || Buffer.byteLength(value) > 4 * 1024 * 1024) throw Error("invalid_input");
    const result = await handoffPosting(channel, JSON.parse(value));
    console.log(JSON.stringify(result));
  } catch {
    console.log(
      JSON.stringify({
        target: "development-db",
        status: "blocked",
        reason: "check_window_or_verify_before_retry",
      }),
    );
  } finally {
    lines.close();
    process.stdin.pause();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || process.argv[2] !== "--manual") process.exitCode = 64;
  else await postingStdin("manual");
}
