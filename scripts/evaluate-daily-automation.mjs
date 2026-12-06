// Replay existing receipts and delivery states without contacting the bank or sending a question.
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { combinedStatus, reviewAfterLedger } from "./dgkma-automation-daily.mjs";
import { emptyVerifiedRange, liveCoverage } from "./general-ledger-review.mjs";
import { verifyDailyProof } from "./ibk-daily-ledger.mjs";
import { digest, home, readJson } from "./lib/rights-onboarding-files.mjs";

async function markers(path) {
  try {
    return await readdir(path);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function replay(date, live) {
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
  const bank = join(home, "ibk-daily"),
    review = join(home, "general-ledger-review");
  const job = await readJson(join(bank, date + ".json"));
  assert.equal(job.date, date);
  const prefix = join(bank, job.requestId);
  const window = await readJson(prefix + ".window.json"),
    proof = await readJson(prefix + ".receipt.json");
  const checked = await verifyDailyProof(job, window, proof, new Date(window.queriedAt));
  const files = await markers(review);
  const saved = await readJson(
    join(
      review,
      date + (files.includes(date + ".result.v2.json") ? ".result.v2.json" : ".result.json"),
    ),
  );
  assert.equal(saved.requestId, job.requestId);
  assert.equal(saved.hash, digest([job.requestId, window, proof]));
  const empty = emptyVerifiedRange(window, checked);
  const output = {
    date,
    bankReceipt: checked.status,
    newTransactions: checked.newTransactions,
    emptyRange: empty,
  };

  const forbidden = () => {
    throw new Error("replay_attempted_external_work");
  };
  const remaining = saved.rows.length;
  // Reuse the historical result for each actual stage. Never invoke the relay or a worker.
  const route = (asked, relayState) =>
    reviewAfterLedger(
      date,
      job.requestId,
      (_script, op) => {
        if (op === "current" || op === "result")
          return {
            code: 0,
            output: {
              status: "checked",
              remaining,
              asked,
              open: saved.open,
              unclassified: saved.unclassified,
            },
          };
        if (op === "relay" && !asked && relayState)
          return { code: 0, output: { status: relayState, remaining } };
        return forbidden();
      },
      forbidden,
      forbidden,
    );
  const relay = await markers(join(review, date + ".relay"));
  if (!Number.isInteger(saved.open)) {
    assert.equal((await route(false)).status, "review_pending");
    output.historicalReceiptNeedsCoverage = true;
  } else if (remaining && relay.length === 1) {
    const before = await route(false, relay[0]);
    assert.equal(combinedStatus("success", before.status), "partial");
    output.beforeAcknowledgment = before.status;
  }
  if (
    Number.isInteger(saved.open) &&
    (await markers(join(review, date + ".question"))).includes("asked") &&
    remaining
  ) {
    const after = await route(true);
    assert.equal(after.status, "asked");
    assert.equal(combinedStatus("success", after.status), "success");
    output.acknowledgedWithoutRelay = true;
  } else if (Number.isInteger(saved.open) && !remaining) {
    assert.equal((await route(false)).status, saved.open ? "awaiting_evidence" : "no_questions");
  }
  assert.equal(combinedStatus("success", "queued"), "partial");
  assert.equal(combinedStatus("failed", "asked"), "failed");
  if (live) {
    const start = performance.now();
    const checklist = await liveCoverage(date);
    output.currentChecklist = {
      open: checklist.open,
      questions: checklist.questions.length,
      unclassified: checklist.unclassified,
      untracked: checklist.untrackedRows.length,
      timeMs: Math.round(performance.now() - start),
    };
    if (empty && !checklist.open && !checklist.unclassified) {
      let screened = false;
      const afterClosure = await reviewAfterLedger(
        date,
        job.requestId,
        (_script, op) => {
          assert.ok(["current", "result"].includes(op));
          return {
            code: 0,
            output: screened
              ? {
                  status: "checked",
                  remaining: 0,
                  open: checklist.open,
                  unclassified: checklist.unclassified,
                }
              : { status: "pending" },
          };
        },
        forbidden,
        () => {
          screened = true;
          return "checked";
        },
      );
      assert.equal(afterClosure.status, "no_questions");
      assert.equal(afterClosure.route, "deterministic");
      output.afterClosure = { status: afterClosure.status, evidenceWorkers: 0, relayCalls: 0 };
    }
  }
  return output;
}

const [date, flag, ...extra] = process.argv.slice(2);
if (!date || extra.length || (flag && flag !== "--current-notion")) {
  console.error("사용법: node scripts/evaluate-daily-automation.mjs YYYY-MM-DD [--current-notion]");
  process.exitCode = 64;
} else {
  try {
    console.log(JSON.stringify(await replay(date, Boolean(flag))));
  } catch (error) {
    console.error(JSON.stringify({ status: "failed", reason: error.code ?? error.name }));
    process.exitCode = 1;
  }
}
