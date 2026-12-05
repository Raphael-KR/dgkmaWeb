#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { link, mkdir, readdir, unlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  digest,
  home,
  readJson,
  readLedgerResult,
  receiptPath,
  writeJson,
} from "./lib/rights-onboarding-files.mjs";

const directory = join(home, "ibk-daily");
const seoul = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" });
const sha = /^[0-9a-f]{64}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const requestPath = (date) => join(directory, date + ".json");
const attachment = (job, kind) => join(directory, job.requestId + "." + kind + ".json");

function requireMatch(condition, reason) {
  if (!condition) throw new Error(reason);
}
async function optional(path) {
  try {
    return await readJson(path);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
// Publish a complete record only once, even if two copies of the app start together.
async function publish(path, value) {
  const temporary = path + "." + randomUUID();
  await writeJson(temporary, value);
  try {
    await link(temporary, path);
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  } finally {
    await unlink(temporary);
  }
}
export { publish as publishLedgerRecord };

function validJob(job, date, requestId) {
  requireMatch(
    job?.schema === "dgkma.ibk-daily/1" &&
      job.date === date &&
      uuid.test(job.requestId) &&
      job.requestId === requestId &&
      seoul.format(new Date(job.startedAt)) === date,
    "request_mismatch",
  );
  return job;
}
function freshQuery(job, queriedAt, now) {
  const time = Date.parse(queriedAt);
  requireMatch(
    Number.isFinite(time) &&
      time >= Date.parse(job.startedAt) &&
      time <= now.getTime() &&
      seoul.format(time) === job.date &&
      seoul.format(now) === job.date,
    "query_outside_request",
  );
}
function checkpoint(input) {
  requireMatch(
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(input?.at) &&
      Number.isSafeInteger(input.amount) &&
      Number.isSafeInteger(input.balance),
    "invalid_checkpoint",
  );
  return { at: input.at, amount: input.amount, balance: input.balance };
}
function samePoint(a, b) {
  return digest(checkpoint(a)) === digest(checkpoint(b));
}
const sameWindow = (a, b) =>
  a.queriedAt === b.queriedAt &&
  a.newCount === b.newCount &&
  samePoint(a.from, b.from) &&
  samePoint(a.to, b.to);

async function bindBankSpace(job, input) {
  requireMatch(typeof input.space === "string" && /^[1-9]\d*$/.test(input.space), "invalid_space");
  const opening = { space: input.space, from: checkpoint(input.from) };
  const path = attachment(job, "opening");
  if (!(await publish(path, opening))) {
    const prior = await readJson(path);
    requireMatch(
      prior.space === opening.space && samePoint(prior.from, opening.from),
      "opening_changed",
    );
  }
  return { status: "bound" };
}

async function begin(now) {
  const date = seoul.format(now);
  const job = {
    schema: "dgkma.ibk-daily/1",
    date,
    requestId: randomUUID(),
    startedAt: now.toISOString(),
  };
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (await publish(requestPath(date), job)) return { status: "new", requestId: job.requestId };
  const existing = await readJson(requestPath(date));
  validJob(existing, date, existing?.requestId);
  const checked = await status(existing, now);
  return { status: checked.status, requestId: existing.requestId };
}

async function lastUnfinishedCheckpoint(job) {
  // A crash between Sheets writes, or before DB verification, must keep its opening transaction.
  const dates = (await readdir(directory))
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name) && name.slice(0, 10) < job.date)
    .sort()
    .reverse();
  for (const name of dates) {
    const previous = await readJson(join(directory, name));
    validJob(previous, name.slice(0, 10), previous?.requestId);
    if (await optional(attachment(previous, "receipt"))) return null;
    const stage = await optional(attachment(previous, "window"));
    if (stage) return checkpoint(stage.from);
  }
  return null;
}

async function stageWindow(job, input, now) {
  freshQuery(job, input.queriedAt, now);
  const opening = await readJson(attachment(job, "opening"));
  requireMatch(
    opening.space === input.space && samePoint(opening.from, input.from),
    "opening_changed",
  );
  requireMatch(
    count(input.newCount) &&
      count(input.bankAdded) &&
      count(input.annualAdded) &&
      input.bankAdded <= input.newCount &&
      input.annualAdded <= input.newCount,
    "invalid_counts",
  );
  const window = {
    queriedAt: input.queriedAt,
    from: checkpoint(input.from),
    to: checkpoint(input.to),
    newCount: input.newCount,
    bankAdded: input.bankAdded,
    annualAdded: input.annualAdded,
  };
  const path = attachment(job, "window");
  if (!(await publish(path, window))) {
    const prior = await readJson(path);
    requireMatch(
      sameWindow(prior, window) &&
        window.bankAdded <= prior.bankAdded &&
        window.annualAdded <= prior.annualAdded,
      "window_changed",
    );
  }
  return { status: "staged" };
}

// Re-read both canonical files on every check. The plan hash identifies a draft, never a send approval.
export async function verifyDailyProof(job, window, proof, now = new Date()) {
  requireMatch(window && proof && sha.test(proof.planHash), "missing_proof");
  freshQuery(job, window.queriedAt, now);
  const { plan, hash } = await readJson(join(home, "plans", proof.planHash + ".json"));
  requireMatch(
    plan?.schema === "dgkma.rights-plan/1" &&
      hash === proof.planHash &&
      digest(plan) === hash &&
      typeof plan.ledger === "string" &&
      dirname(plan.ledger) === join(home, "verified") &&
      /^[0-9a-f]{64}\.json$/.test(basename(plan.ledger)),
    "plan_mismatch",
  );
  const ledger = await readLedgerResult(plan.ledger);
  requireMatch(
    plan.ledger === receiptPath(ledger.scope) &&
      plan.ledgerHash === digest(ledger) &&
      ledger.checks.database === "heliumdb" &&
      sameWindow(window, ledger.scope),
    "ledger_mismatch",
  );
  requireMatch(
    count(window.bankAdded) &&
      count(window.annualAdded) &&
      window.bankAdded <= ledger.scope.newCount &&
      window.annualAdded <= ledger.scope.newCount,
    "invalid_counts",
  );
  requireMatch(
    Array.isArray(proof.unclassifiedRows) &&
      proof.unclassifiedRows.every((row) => Number.isSafeInteger(row) && row >= 4),
    "invalid_unclassified_rows",
  );
  const rows = new Set([
    ...proof.unclassifiedRows,
    ...ledger.scope.unclassified.map((item) => item.row),
  ]);
  return {
    status: "verified",
    newTransactions: ledger.scope.newCount,
    bankAdded: window.bankAdded,
    annualAdded: window.annualAdded,
    unclassified: rows.size,
  };
}
async function status(job, now) {
  const proof = await optional(attachment(job, "receipt"));
  if (!proof) return { status: "pending" };
  return verifyDailyProof(job, await readJson(attachment(job, "window")), proof, now);
}

async function run(command, args) {
  const now = new Date();
  const { values } = parseArgs({
    args,
    options: { request: { type: "string" }, evidence: { type: "string" } },
  });
  if (command === "begin" && !args.length) return begin(now);
  requireMatch(
    ["verify", "context", "bind", "stage", "finish"].includes(command) && uuid.test(values.request),
    "invalid_arguments",
  );
  const date = seoul.format(now);
  const job = validJob(await readJson(requestPath(date)), date, values.request);
  if (command === "verify") return status(job, now);
  if (command === "context") {
    const checked = await status(job, now);
    if (checked.status === "verified") return checked;
    const opening = await optional(attachment(job, "opening"));
    return {
      status: "pending",
      startedAt: job.startedAt,
      space: opening?.space ?? null,
      checkpoint: opening?.from ?? (await lastUnfinishedCheckpoint(job)),
    };
  }
  const input = JSON.parse(values.evidence);
  if (command === "bind") return bindBankSpace(job, input);
  if (command === "stage") return stageWindow(job, input, now);
  const proof = { planHash: input.planHash, unclassifiedRows: input.unclassifiedRows };
  const report = await verifyDailyProof(job, await readJson(attachment(job, "window")), proof, now);
  const path = attachment(job, "receipt");
  if (!(await publish(path, proof)))
    requireMatch(digest(await readJson(path)) === digest(proof), "receipt_conflict");
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  run(command, args)
    .then((result) => {
      console.log(JSON.stringify(result));
      if (command === "verify" && result.status === "pending") process.exitCode = 2;
    })
    .catch((error) => {
      const reason = /^[a-z_]+$/.test(error.message) ? error.message : "ledger_verification_error";
      console.log(JSON.stringify({ status: "failed", reason }));
      process.exitCode = 1;
    });
}
