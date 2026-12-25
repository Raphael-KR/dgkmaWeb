#!/usr/bin/env node
import { accountingCore } from "./lib/accounting-core.mjs";
import { randomUUID } from "node:crypto";
import { constants, link, mkdir, open, readFile, readdir, unlink } from "node:fs/promises";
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
    if (error.code === "ENOENT") return undefined;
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

export function submittedResultBinding(job, opening, submittedAt, now) {
  freshQuery(job, submittedAt, now);
  return { space: opening.space, fromHash: digest(checkpoint(opening.from)), submittedAt };
}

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

// An operator may attest that the old tab closed before submission. This is
// distinct from a ledger receipt and never advances the verified checkpoint.
async function closedPreparation(job, runStart, now) {
  const stop = await interruptionRecord(job, "prepare", now);
  requireMatch(
    stop?.stage === "request_reserved" && stop.reason === "bank_prepare_failed",
    "not_a_preparation_stop",
  );
  const lines = (await readFile(join(home, "daily.log"), "utf8")).split("\n");
  const matches = [];
  for (const line of lines) {
    if (!line.includes(runStart)) continue;
    const entry = JSON.parse(line);
    if (entry.startedAt === runStart && entry.finishedAt && entry.ledger) matches.push(entry);
  }
  const [run] = matches;
  const worker = run?.ledger;
  const gap = Date.parse(job.startedAt) - Date.parse(runStart);
  requireMatch(
    matches.length === 1 &&
      run.date === job.date &&
      run.status === "partial" &&
      gap >= 0 &&
      gap < 30000 &&
      Date.parse(run.finishedAt) >= Date.parse(stop.at) &&
      Date.parse(run.finishedAt) <= now.getTime() &&
      worker.workerMode === "new" &&
      worker.workerExit === 0 &&
      worker.worker?.startedThreads === 1 &&
      worker.worker.completedTurns === 1 &&
      worker.status === "pending" &&
      worker.lastConfirmedStage === stop.stage &&
      worker.reason === stop.reason &&
      worker.workerReported?.stage === stop.stage &&
      worker.workerReported.reason === stop.reason,
    "preparation_exit_unconfirmed",
  );
  for (const kind of ["opening", "read-resume", "handoff", "window", "receipt"])
    requireMatch((await optional(attachment(job, kind))) === undefined, "unresolved_request");
  requireMatch(!(await lastUnfinishedCheckpoint(job)), "previous_window_unverified");
  const dir = join(home, "..", ".ibk-quick-inquiry");
  const midnight = Date.parse(job.date + "T00:00:00+09:00");
  for (const name of await readdir(dir)) {
    const file = join(dir, name);
    if (/^\d+\.json$/.test(name)) {
      requireMatch((await readJson(file)).range?.to < job.date, "outstanding_workspace");
    } else if (/^\d+\.json\.submitted(?:\.\d+)?\.status\.json$/.test(name)) {
      const item = await readJson(file);
      requireMatch(Date.parse(item.submittedAt) < midnight, "outstanding_submission");
    } else if (/^\d+\.json\.submitted$/.test(name)) {
      requireMatch(
        Date.parse((await readFile(file, "utf8")).trim()) < midnight,
        "outstanding_submission",
      );
    }
  }
  return {
    requestId: job.requestId,
    closedUnsubmitted: runStart,
    stop,
    finishedAt: run.finishedAt,
  };
}

// Only the operator creates this short-lived, request-specific authorization.
async function rerunBasis(job, evidence, now, closedUnsubmitted) {
  if (closedUnsubmitted !== undefined) {
    requireMatch(
      evidence === undefined &&
        typeof closedUnsubmitted === "string" &&
        Number.isFinite(Date.parse(closedUnsubmitted)) &&
        new Date(closedUnsubmitted).toISOString() === closedUnsubmitted &&
        seoul.format(Date.parse(closedUnsubmitted)) === job.date,
      "invalid_rerun_source",
    );
    return closedPreparation(job, closedUnsubmitted, now);
  }
  requireMatch(sha.test(evidence), "bad_receipt");
  const path = join(home, "verified", evidence + ".json");
  const ledger = await readLedgerResult(path);
  const { queriedAt } = ledger.scope;
  freshQuery(job, queriedAt, now);
  requireMatch(
    ledger.schema === "dgkma.rights-ledger/2" &&
      digest(ledger) === evidence &&
      ledger.scope.source === "dgkma-ibk-quick-ledger/v1",
    "wrong_ledger",
  );
  const checked = await status(job, now);
  if (checked.status === "verified") {
    const proof = await readJson(attachment(job, "receipt"));
    const { plan } = await readJson(join(home, "plans", proof.planHash + ".json"));
    requireMatch(plan.ledgerHash === evidence, "wrong_receipt");
  } else {
    const stop = await interruptionRecord(job, "prepare", now);
    requireMatch(
      checked.lastConfirmedStage === "request_reserved" &&
        checked.reason === "browser_user_control" &&
        stop?.at < queriedAt &&
        !(await lastUnfinishedCheckpoint(job)),
      "unresolved_request",
    );
    for (const kind of ["opening", "read-resume", "handoff", "window", "receipt"])
      requireMatch((await optional(attachment(job, kind))) === undefined, "unresolved_request");
  }
  const dir = join(home, "..", ".ibk-quick-inquiry");
  const suffix = ".json.submitted." + Date.parse(queriedAt) + ".status.json";
  const files = await readdir(dir);
  for (const name of files) {
    const archived = /^\d+\.json\.submitted\.(\d+)\.status\.json$/.exec(name);
    if (archived) requireMatch(Number(archived[1]) <= Date.parse(queriedAt), "newer_bank_record");
  }
  const matches = files.filter((f) => f.endsWith(suffix));
  requireMatch(matches.length === 1, "bank_read_unconfirmed");
  const record = await readJson(join(dir, matches[0]));
  requireMatch(
    record.schema === "dgkma.ibk-submit/1" &&
      record.submittedAt === queriedAt &&
      matches[0] === record.space + suffix &&
      record.stage === "bank_result_read" &&
      record.reason === "none" &&
      record.events.at(-1)?.stage === "bank_result_read" &&
      record.events.at(-1).attempt === record.attempt &&
      Date.parse(record.events.at(-1).at) >= Date.parse(queriedAt) &&
      Date.parse(record.events.at(-1).at) <= now.getTime() &&
      record.events.some((e) => e.attempt === record.attempt && e.stage === "click_confirmed") &&
      record.events.some(
        (e) => e.attempt === record.attempt && e.stage === "bank_response_received",
      ),
    "bank_read_unconfirmed",
  );
  for (const file of files.filter((f) =>
    /^[0-9]+\.json(?:\.submitted(?:\.status\.json)?)?$/.test(f),
  )) {
    const filePath = join(dir, file);
    const t = file.endsWith(".submitted")
      ? (await readFile(filePath, "utf8")).trim()
      : file.endsWith(".status.json")
        ? (await readJson(filePath)).submittedAt
        : undefined;
    if (t !== undefined)
      requireMatch(Date.parse(t) < Date.parse(queriedAt), "outstanding_submission");
    else requireMatch((await readJson(filePath)).range?.to < job.date, "outstanding_workspace");
  }
  return { requestId: job.requestId, evidence, queriedAt, previous: checked.status };
}

async function consumeRerun(existing, job, now) {
  const grant = await interruptionRecord(existing, "rerun", now);
  if (!grant || now.getTime() - Date.parse(grant.at) > 300000) return false;
  const basis = await rerunBasis(existing, grant.evidence, now, grant.closedUnsubmitted);
  requireMatch(digest(basis) === grant.binding, "rerun_basis_changed");
  if (!(await publish(attachment(existing, "rerun-claimed"), job))) return false;
  requireMatch(await publish(attachment(existing, "original"), existing), "archive_conflict");
  requireMatch(
    digest(existing) === digest(await readJson(requestPath(job.date))),
    "request_changed",
  );
  await writeJson(requestPath(job.date), { ...job, previousRequestId: existing.requestId });
  return true;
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
  if (process.env.DGKMA_AUTOMATION_APP === "1" && (await consumeRerun(existing, job, now)))
    return { status: "new", requestId: job.requestId };
  const checked = await status(existing, now);
  return { status: checked.status, requestId: existing.requestId, nextAction: checked.nextAction };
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
  const resume = await optional(attachment(job, "read-resume"));
  if (resume) {
    requireMatch(
      digest(resume) === digest(submittedResultBinding(job, opening, input.queriedAt, now)),
      "resume_binding_changed",
    );
  }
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
    plan.ledger === receiptPath(ledger.scope, ledger) &&
      plan.ledgerHash === digest(ledger) &&
      (ledger.schema === "dgkma.rights-ledger/2" ||
        (!proof.productionRightsRequired && ledger.checks.database === "heliumdb")),
    "ledger_mismatch",
  );
  // Existing receipts remain readable. New ones must bind the production check via ledgerHash.
  if (proof.productionRequired) {
    const prod = ledger.checks.production;
    requireMatch(
      prod?.status === "verified" &&
        prod.remaining === 0 &&
        prod.memberYearDifferences === 0 &&
        count(prod.receipts) &&
        count(prod.allocations) &&
        typeof prod.recordedThrough === "string" &&
        Number.isFinite(Date.parse(prod.recordedThrough)),
      "production_unverified",
    );
  }
  return accountingCore("proof", {
    window,
    scope: ledger.scope,
    bankAdded: window.bankAdded,
    annualAdded: window.annualAdded,
    rows: proof.unclassifiedRows,
    previouslyOpen: ledger.scope.unclassified.map((item) => item.row),
    ...(proof.unclassifiedLocations && {
      locations: proof.unclassifiedLocations,
      previouslyOpenLocations: ledger.scope.unclassified,
    }),
  });
}
// A worker report is not bank evidence. Accept only milestones written for this exact intent.
const submissionReasons = new Map([
  ["button_checked", ["none", "button_not_ready"]],
  ["submission_intent_recorded", ["none", "click_not_sent", "click_unconfirmed", "bank_dialog"]],
  ["click_confirmed", ["none", "bank_response_unconfirmed"]],
  [
    "bank_response_received",
    ["none", "bank_dialog", "bank_keyboard_error", "result_collection_failed"],
  ],
  ["bank_result_read", ["none"]],
]);

async function readSubmissionStatus(file, space, page, submittedAt) {
  let record;
  try {
    record = await readJson(file + ".submitted.status.json");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  requireMatch(
    record?.schema === "dgkma.ibk-submit/1" &&
      typeof record.space === "string" &&
      record.space === space &&
      /^p\d+$/.test(record.page) &&
      record.page === page &&
      record.submittedAt === submittedAt &&
      new Date(submittedAt).toISOString() === submittedAt &&
      submissionReasons.get(record.stage)?.includes(record.reason) &&
      [1, 2].includes(record.attempt),
    "submission_status_mismatch",
  );
  const { stage, reason, attempt } = record;
  // The skill can include its event trail. Never forward it or the workspace identifiers.
  if (Object.hasOwn(record, "events")) {
    const last = Array.isArray(record.events) && record.events.at(-1);
    requireMatch(
      last?.stage === stage && last.reason === reason && last.attempt === attempt,
      "submission_event_mismatch",
    );
  }
  return { stage, reason, attempt };
}

const preparationReasons = new Set([
  "bank_dialog",
  "bank_keyboard_error",
  "previous_submission_unresolved",
  "previous_window_unverified",
  "browser_user_control",
  "bank_workspace_unavailable",
  "bank_prepare_failed",
  "sheets_unavailable",
  "books_unverified",
]);

// These records explain why a job stopped. Neither grants control or a retry.
async function interruptionRecord(job, kind, now) {
  let file;
  try {
    file = await open(
      attachment(job, kind),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  try {
    const info = await file.stat();
    requireMatch(
      info.isFile() && info.uid === process.getuid() && (info.mode & 0o7777) === 0o600,
      "invalid_preparation_file",
    );
    const record = JSON.parse(await file.readFile("utf8"));
    requireMatch(
      record?.schema === `dgkma.ibk-${kind}/1` &&
        record.requestId === job.requestId &&
        record.startedAt === job.startedAt &&
        typeof record.at === "string" &&
        new Date(record.at).toISOString() === record.at,
      "preparation_status_mismatch",
    );
    freshQuery(job, record.at, now);
    return record;
  } finally {
    await file.close();
  }
}

// A submit marker is written before the bank click and may disappear after collection.
// Only an exact, current marker can authorize reading the previously submitted result.
async function inspectPending(job, now) {
  let stage = "request_reserved";
  const pending = (reason, nextAction = "check_existing_result") => ({
    status: "pending",
    lastConfirmedStage: stage,
    reason,
    nextAction,
  });
  const paused = (source) => ({
    ...pending("browser_user_control", "await_user"),
    controlSource: ["automation", "user"].includes(source) ? source : "unknown",
  });
  try {
    const opening = await optional(attachment(job, "opening"));
    const window = await optional(attachment(job, "window"));
    if (opening === undefined && window === undefined) {
      const record = await interruptionRecord(job, "prepare", now);
      if (!record) return pending("opening_unconfirmed");
      requireMatch(
        record.stage === "request_reserved" && preparationReasons.has(record.reason),
        "preparation_status_mismatch",
      );
      return record.reason === "browser_user_control"
        ? paused(record.controlSource)
        : pending(record.reason);
    }
    if (!opening) return pending("evidence_conflict");
    requireMatch(/^[1-9]\d*$/.test(opening.space), "invalid_space");
    const from = checkpoint(opening.from);
    stage = "opening_bound";
    if (window) {
      freshQuery(job, window.queriedAt, now);
      requireMatch(samePoint(from, window.from), "opening_changed");
      checkpoint(window.to);
      requireMatch(
        [window.newCount, window.bankAdded, window.annualAdded].every(count) &&
          window.bankAdded <= window.newCount &&
          window.annualAdded <= window.newCount,
        "invalid_counts",
      );
      stage = "window_staged";
      return pending("receipt_missing", "reconcile_recorded_window");
    }
    const file = join(home, "..", ".ibk-quick-inquiry", opening.space + ".json");
    const state = await optional(file);
    if (!state) return pending("bank_workspace_unavailable");
    requireMatch(
      String(state.space) === opening.space &&
        /^p\d+$/.test(state.page) &&
        state.range?.from === from.at.slice(0, 10) &&
        state.range?.to === job.date &&
        samePoint(from, state.range?.checkpoint),
      "opening_changed",
    );
    stage = "bank_workspace_matched";
    let submittedAt;
    try {
      submittedAt = (await readFile(file + ".submitted", "utf8")).trim();
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      const record = await interruptionRecord(job, "handoff", now);
      if (!record) return pending("submission_unconfirmed");
      // A stale handoff must never override later submission evidence.
      requireMatch(
        record.source === "automation" &&
          record.reason === "browser_user_control" &&
          record.space === opening.space &&
          record.page === state.page &&
          uuid.test(state.guard) &&
          record.guard === state.guard &&
          (await optional(file + ".submitted.status.json")) === undefined,
        "handoff_mismatch",
      );
      return paused("automation");
    }
    const binding = submittedResultBinding(job, opening, submittedAt, now);
    stage = "submission_intent_recorded";
    const progress = await readSubmissionStatus(file, opening.space, state.page, submittedAt);
    if (!progress) return { ...pending("result_unverified", "read_existing_result"), binding };

    stage = progress.stage;
    const { reason, attempt } = progress;
    // Only the skill may retry a proven pre-click failure, during the original invocation.
    if (
      stage === "button_checked" ||
      ["click_not_sent", "bank_dialog", "bank_keyboard_error"].includes(reason)
    ) {
      return { ...pending(reason === "none" ? "submission_unconfirmed" : reason), attempt };
    }
    return {
      ...pending(reason === "none" ? "result_unverified" : reason, "read_existing_result"),
      attempt,
      binding,
    };
  } catch (error) {
    return pending(error.code ? "evidence_unavailable" : "evidence_conflict");
  }
}

async function status(job, now) {
  const proof = await optional(attachment(job, "receipt"));
  if (proof) return verifyDailyProof(job, await readJson(attachment(job, "window")), proof, now);
  const { lastConfirmedStage, reason, nextAction, attempt, controlSource } = await inspectPending(
    job,
    now,
  );
  return { status: "pending", lastConfirmedStage, reason, nextAction, attempt, controlSource };
}

// Called under the same process lock as the first worker, immediately before recovery.
// The regular connector enforces this immutable binding on every subsequent phase.
async function claimExistingRead(job, now) {
  requireMatch(!(await optional(attachment(job, "receipt"))), "already_recorded");
  const { binding } = await inspectPending(job, now);
  requireMatch(binding, "existing_result_unconfirmed");
  const file = attachment(job, "read-resume");
  if (!(await publish(file, binding))) {
    requireMatch(digest(await readJson(file)) === digest(binding), "resume_binding_changed");
  }
  return { status: "read_existing_result" };
}

async function run(command, args) {
  const now = new Date();
  const { values } = parseArgs({
    args,
    options: {
      request: { type: "string" },
      evidence: { type: "string" },
      "closed-unsubmitted": { type: "string" },
    },
  });
  if (command === "begin" && !args.length) return begin(now);
  requireMatch(
    [
      "preview-rerun",
      "authorize-rerun",
      "verify",
      "context",
      "claim-read",
      "bind",
      "stage",
      "finish",
    ].includes(command) && uuid.test(values.request),
    "invalid_arguments",
  );
  const date = seoul.format(now);
  const job = validJob(await readJson(requestPath(date)), date, values.request);
  if (command === "preview-rerun" || command === "authorize-rerun") {
    const basis = await rerunBasis(job, values.evidence, now, values["closed-unsubmitted"]);
    if (command === "preview-rerun")
      return {
        status: "eligible",
        queriedAt: basis.queriedAt,
        closedUnsubmitted: basis.closedUnsubmitted,
      };
    const grant = {
      schema: "dgkma.ibk-rerun/1",
      requestId: job.requestId,
      startedAt: job.startedAt,
      at: now.toISOString(),
      evidence: values.evidence,
      closedUnsubmitted: basis.closedUnsubmitted,
      binding: digest(basis),
    };
    requireMatch(await publish(attachment(job, "rerun"), grant), "already_requested");
    return { status: "authorized", validSeconds: 300 };
  }
  if (command === "verify") return status(job, now);
  if (command === "claim-read") return claimExistingRead(job, now);
  if (command === "context") {
    if (await optional(attachment(job, "receipt"))) return status(job, now);
    const opening = await optional(attachment(job, "opening"));
    const resume = await optional(attachment(job, "read-resume"));
    if (resume) {
      requireMatch(
        opening &&
          digest(resume) === digest(submittedResultBinding(job, opening, resume.submittedAt, now)),
        "resume_binding_changed",
      );
    }
    return {
      status: "pending",
      startedAt: job.startedAt,
      space: opening?.space ?? null,
      checkpoint: opening?.from ?? (await lastUnfinishedCheckpoint(job)),
      existingSubmissionAt: resume?.submittedAt ?? null,
    };
  }
  const input = JSON.parse(values.evidence);
  if (command === "bind") return bindBankSpace(job, input);
  if (command === "stage") return stageWindow(job, input, now);
  const proof = {
    productionRequired: true,
    productionRightsRequired: true,
    planHash: input.planHash,
    unclassifiedRows: input.unclassifiedRows,
    ...(input.unclassifiedLocations && { unclassifiedLocations: input.unclassifiedLocations }),
  };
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
