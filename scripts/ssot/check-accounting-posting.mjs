// Opt-in development test. The main suite rolls back its schema. Response-loss
// checks commit only connection-local temporary tables. No provider calls.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { developmentDbConfig } from "../../server/tests/development-db-target.ts";
import { adminDuesLedgerSql } from "../../server/modules/dues/admin-ledger-query.ts";
import { processPosting } from "./accounting-posting.mjs";
import { handoffPosting } from "../lib/accounting-posting.mjs";
const schema = "test_posting_" + randomUUID().replaceAll("-", "");
const source = (file) => readFile(new URL(file, import.meta.url), "utf8");
let phase = "target";
const passed = [];
function mark(name) {
  passed.push(name);
  phase = name;
}
const key = (r) => ({ at: r.at, amount: r.credit - r.debit, balance: r.balance });
const bank = (time, amount, balance) => ({
  at: "2026-12-01 09:00:" + time,
  credit: Math.max(0, amount),
  debit: Math.max(0, -amount),
  balance,
  description: "SYNTHETIC_BANK",
  bankMemo: "PRIVATE_MEMO",
});
const windowOf = (rows) => ({
  account: "기업",
  complete: true,
  throughCheckpoint: true,
  issues: [],
  queriedAt: "2026-12-01T01:00:00Z",
  from: "2026-12-01",
  to: "2026-12-01",
  transactions: rows,
  count: rows.length,
  checkpoint: key(rows[0]),
  last: key(rows.at(-1)),
  currentBalance: rows.at(-1).balance,
});
const post = (rows, classifications = []) => ({
  requestId: randomUUID(),
  channel: "manual",
  actor: "test-clerk",
  reason: "confirmed-window",
  operation: "post",
  inquiry: windowOf(rows),
  classifications,
});
const correct = (transactionId, revision, patch) => ({
  requestId: randomUUID(),
  channel: "manual",
  actor: "test-clerk",
  reason: "correct-evidence",
  operation: "correct",
  correction: { bank: "기업", transactionId, revision, patch },
});
const envelope = (request, mode = "preview", confirmation) => ({
  target: "development-db",
  mode,
  request,
  confirmation,
});

async function createTrial(c) {
  await c.query(`CREATE TABLE public.users (id uuid PRIMARY KEY,alumni_name text,generation text,department text,alumni_status text);
    CREATE TABLE public.payments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid REFERENCES public.users(id),
      amount integer NOT NULL,year int NOT NULL,type text NOT NULL,status text NOT NULL,receipt_url text)`);
  for (const file of [
    "../lib/dues-ledger-contract.sql",
    "accounting.sql",
    "accounting-evidence.sql",
    "accounting-office.sql",
    "accounting-posting.sql",
  ]) {
    const sql = await source(file);
    // No roles or grants are created by this test.
    await c.query(
      file === "accounting-office.sql"
        ? sql.slice(sql.indexOf("CREATE TABLE"), sql.indexOf("REVOKE ALL"))
        : sql,
    );
  }
}

async function fixture(c) {
  const first = randomUUID(),
    second = randomUUID();
  await c.query(
    `INSERT INTO public.users VALUES ($1,'시험갑','1기','한의학과','회원'),($2,'시험을','2기','한의학과','회원')`,
    [first, second],
  );
  const anchor = bank("01", 10000, 10000);
  const expense = bank("02", -9000, 1000);
  const id = randomUUID();
  await c.query(
    `INSERT INTO public.accounting_transactions(id,bank_alias,occurred_on,occurred_time,amount,balance,source_sheet_id,source_row)
      VALUES($1,'기업','2026-12-01','09:00:01',10000,10000,10,3)`,
    [id],
  );
  await c.query(
    `INSERT INTO public.accounting_entries(transaction_id,line_no,entry_kind,amount,source_row,category)
     VALUES($1,1,'수입',10000,3,'이월')`,
    [id],
  );
  return { first, second, anchor, expense };
}

async function exercise(c, peer) {
  phase = "fixture";
  const { first, second, anchor, expense } = await fixture(c);
  const run = (...args) => processPosting(c, envelope(...args));
  async function apply(r) {
    const plan = await run(r);
    assert.equal(plan.status, "preview");
    const result = await run(r, "apply", plan.confirmation);
    assert.equal(result.status, "applied");
    assert.equal((await run(r, "verify")).status, "verified");
    await c.query("SET CONSTRAINTS ALL DEFERRED");
    return result;
  }
  async function reject(action, reason) {
    await c.query("SAVEPOINT expected");
    let error;
    try {
      await action();
    } catch (e) {
      error = e;
    }
    await c.query("ROLLBACK TO expected; RELEASE expected");
    assert.ok(error && (error.message === reason || error.code === reason), "expected " + reason);
  }
  const txId = async (request) =>
    (
      await c.query(
        "SELECT transaction_id AS id FROM public.accounting_postings WHERE request_id=$1",
        [request.requestId],
      )
    ).rows[0].id;
  const manual = post([anchor, expense]);
  const scheduled = {
    ...manual,
    requestId: randomUUID(),
    channel: "scheduled",
    actor: "ibk-daily",
  };
  delete scheduled.classifications;
  const saved = {
    opening: { space: "1", from: key(anchor) },
    window: {
      queriedAt: manual.inquiry.queriedAt,
      from: key(anchor),
      to: key(expense),
      newCount: 1,
    },
  };
  const app = (params, records = saved) =>
    handoffPosting(
      "scheduled",
      { ...params, space: "1" },
      async (id, part) => {
        assert.equal(id, scheduled.requestId);
        return records[part];
      },
      async (value) => {
        assert.ok(!JSON.stringify(value).includes("DO_NOT_TRANSMIT"));
        return { target: "development-db", ...(await processPosting(c, value)) };
      },
    );
  phase = "gateway";
  await reject(
    () => app(envelope(scheduled), { ...saved, window: { ...saved.window, newCount: 2 } }),
    "wrong_scheduled_window",
  );
  await reject(() => app({ ...envelope(scheduled), target: "production" }), "invalid_handoff");
  scheduled.inquiry.transactions[1].counterAccount = "DO_NOT_TRANSMIT";
  const preview = await app(envelope(scheduled));
  assert.equal(preview.pending, 1);
  const concurrent = await run(manual);
  await peer.query("BEGIN");
  try {
    await peer.query("SELECT pg_advisory_xact_lock(hashtext('dgkma-accounting'),hashtext('기업'))");
    await reject(() => run(manual, "apply", concurrent.confirmation), "busy");
  } finally {
    await peer.query("ROLLBACK");
  }
  mark("account-lock");
  const result = await app(envelope(scheduled, "apply", preview.confirmation));
  delete scheduled.inquiry.transactions[1].counterAccount;
  assert.equal(result.changed, 1);
  assert.equal((await run(manual)).status, "matched");
  assert.equal((await app(envelope(scheduled, "apply", preview.confirmation))).status, "verified");
  assert.equal((await run(manual, "apply", concurrent.confirmation)).changed, 0);
  await reject(() => run({ ...scheduled, reason: "other" }), "request_conflict");
  await reject(() => run(post([anchor, bank("02", -9000, 1001)])), "bank_gap");
  await reject(() => run(post([anchor, expense, expense])), "ambiguous_bank_key");
  await reject(() => run(post([anchor, bank("03", -9000, 1000)])), "overlap_conflict");
  await c.query("SET CONSTRAINTS ALL DEFERRED");
  mark("replay-and-overlap");
  const original = await txId(scheduled);
  const locate = {
    requestId: randomUUID(),
    channel: "manual",
    actor: "test-clerk",
    reason: "refund-check",
    operation: "locate",
    lookup: { bank: "기업", point: key(expense) },
  };
  const located = await run(locate, "verify");
  assert.equal(located.transactionId, original);
  assert.equal(located.revision, 1);
  assert.deepEqual(located.lines, [{ line: 1, pending: "category" }]);
  await reject(() => run(locate, "apply", preview.confirmation), "lookup_read_only");
  mark("read-only-target");
  const split = correct(original, 1, {
    entries: [
      {
        kind: "지출",
        amount: -7000,
        content: "PRIVATE_STORE",
        memo: "PRIVATE_USE",
        pending: null,
        category: "사업비",
      },
      { kind: "지출", amount: -2000, category: "운영비", evidence: ["fixture-file-1"] },
    ],
    evidence: ["fixture-proof"],
  });
  await reject(() => run(correct(original, 1, { entries: [{ amount: -8000 }] })), "split_total");
  await apply(split);
  await reject(() => run(correct(original, 1, { evidence: ["late-proof"] })), "stale_revision");
  assert.equal((await run(scheduled, "verify")).status, "superseded");
  const proof = correct(original, 2, {
    evidence: ["fixture-proof-updated"],
    entries: [{ memo: "PRIVATE_NEW" }, { evidence: ["fixture-file-2"] }],
  });
  await apply(proof);
  const evidence = await c.query(
    `SELECT count(*)::int AS n FROM public.accounting_entry_history
     WHERE transaction_id=$1 AND actor='test-clerk' AND reason='correct-evidence'`,
    [original],
  );
  assert.ok(evidence.rows[0].n >= 4);
  await reject(
    () => c.query("UPDATE public.accounting_transactions SET amount=1 WHERE id=$1", [original]),
    "P0001",
  );
  await reject(
    () => c.query("DELETE FROM public.accounting_postings WHERE transaction_id=$1", [original]),
    "P0001",
  );
  mark("split-history-and-immutable-facts");
  const partial = bank("03", 2000, 3000),
    full = bank("04", 5000, 8000),
    excess = bank("05", 1, 8001);
  const refund = (from, to) =>
    post(
      [from, to],
      [
        {
          ...key(to),
          entries: [
            {
              amount: to.credit,
              kind: "지출",
              category: "사업비",
              refundOf: { transactionId: original, line: 1 },
            },
          ],
        },
      ],
    );
  assert.equal((await apply(refund(expense, partial))).refunds.netExpense, 5000);
  const fullSimple = post(
    [partial, full],
    [{ ...key(full), category: "사업비", refundOf: { transactionId: original, line: 1 } }],
  );
  const unpaired = structuredClone(full);
  unpaired.bankMemo = "승인취소";
  const held = await run(post([partial, unpaired]));
  assert.equal(held.pending, 1);
  assert.equal(held.refunds.pairs, 0);
  await c.query("SAVEPOINT cancellation");
  const cancelled = { ...full, description: "출금취소", bankMemo: "" };
  const pendingRefund = post([partial, cancelled]);
  const waiting = await apply(pendingRefund);
  assert.equal(waiting.pending, 1);
  assert.equal(waiting.refunds.pairs, 0);
  const awaitingId = await txId(pendingRefund);
  const waitingEntry = (
    await c.query(
      "SELECT entry_kind, pending_code, refund_transaction_id, refund_line_no FROM public.accounting_entries WHERE transaction_id=$1",
      [awaitingId],
    )
  ).rows;
  assert.deepEqual(waitingEntry, [
    {
      entry_kind: "지출",
      pending_code: "refund",
      refund_transaction_id: null,
      refund_line_no: null,
    },
  ]);
  const resolved = await apply(
    correct(awaitingId, 1, {
      entries: [
        { category: "사업비", pending: null, refundOf: { transactionId: original, line: 1 } },
      ],
    }),
  );
  assert.equal(resolved.pending, 0);
  assert.equal(resolved.refunds.full, 1);
  assert.equal(resolved.refunds.refunded, 7000);
  assert.equal(resolved.refunds.netExpense, 0);
  await c.query("ROLLBACK TO cancellation; RELEASE cancellation");
  mark("ibk-cancellation-review");
  const all = await apply(fullSimple);
  assert.equal(all.refunds.full, 1);
  assert.equal(all.refunds.netExpense, 0);
  await reject(() => run(refund(full, excess)), "refund_limit");
  await reject(
    () => run(correct(original, 3, { entries: [{ amount: -6000 }, { amount: -3000 }] })),
    "refund_limit",
  );
  mark("partial-full-excess-refund");
  await c.query("SAVEPOINT cross_bank");
  phase = "manual-cross-bank";
  const origins = [randomUUID(), randomUUID()];
  for (const [i, id] of origins.entries()) {
    const cost = i === 0 ? -6000 : -4000;
    await c.query(
      `INSERT INTO public.accounting_transactions
      (id,bank_alias,occurred_on,occurred_time,amount,balance,evidence_file_ids)
      VALUES ($1,'토스','2026-12-01',$2,$3,$4,$5)`,
      [id, i === 0 ? "09:00:01" : "09:00:02", cost, i === 0 ? 4000 : 0, ["proof-" + i]],
    );
    await c.query(
      `INSERT INTO public.accounting_entries
      (transaction_id,line_no,entry_kind,amount,category) VALUES($1,1,'지출',$2,'사업비')`,
      [id, cost],
    );
  }
  const incoming = bank("05", 5000, 13000);
  const deposit = bank("06", 1000, 14000);
  const returned = bank("07", -1000, 13000);
  const parts = origins.map((transactionId, i) => ({
    amount: i === 0 ? 3000 : 2000,
    refundOf: { transactionId, line: 1 },
    evidence: ["proof-" + i],
  }));
  const record = async (from, to, category) => {
    const req = post([from, to], [{ ...key(to), category }]);
    await apply(req);
    return { transactionId: await txId(req), line: 1 };
  };
  const receipt = await record(full, incoming, "기타수입");
  const pair = {
    deposit: await record(incoming, deposit, "오입금"),
    returned: await record(deposit, returned, "오입금 환불"),
  };
  const correction = correct(receipt.transactionId, 1, {
    entries: parts.map((p) => ({ ...p, kind: "지출", category: "사업비" })),
  });
  const invalid = structuredClone(correction);
  const candidate = invalid.correction.patch.entries[0];
  candidate.evidence = [];
  await reject(() => run(invalid), "refund_evidence_required");
  candidate.evidence = ["proof-1"];
  await reject(() => run(invalid), "refund_evidence_required");
  candidate.evidence = parts[0].evidence;
  candidate.refundOf.line = 2;
  await reject(() => run(invalid), "refund_mismatch");
  await reject(() => run({ ...correction, channel: "scheduled" }), "manual_correction_only");
  // Even a matching receipt and real proof cannot substitute for a manual posting.
  await reject(async () => {
    await c.query(
      `UPDATE public.accounting_entries SET entry_kind='지출',refund_transaction_id=$1,
      refund_line_no=1,evidence_file_ids=ARRAY['proof-0'] WHERE transaction_id=$2`,
      [origins[0], receipt.transactionId],
    );
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
  }, "Refund origin or total mismatch");
  mark("manual-cross-bank");
  phase = "review-settlement";
  const adjustment = { ...receipt, parts };
  const review = (overrides = {}, mode = "verify") =>
    run(
      {
        actor: "test-clerk",
        reason: "review",
        channel: "manual",
        requestId: randomUUID(),
        operation: "settlement",
        settlement: {
          year: 2026,
          opening: 10000,
          closing: 13000,
          refunds: [adjustment],
          returns: [pair],
          ...overrides,
        },
      },
      mode,
    );
  const adjusted = await review();
  assert.deepEqual(adjusted.book, { income: 16000, expense: 13000 });
  assert.deepEqual(adjusted.adjusted, { income: 10000, expense: 7000 });
  assert.equal(adjusted.net, 3000);
  assert.equal(adjusted.changed, 0);
  assert.equal(adjusted.refundDeposits, 1);
  assert.equal(adjusted.refundAmount, 5000);
  assert.equal(adjusted.returnAmount, 1000);
  assert.equal(adjusted.refunds.partial, 2);
  await reject(() => review({}, "apply"), "settlement_read_only");
  await reject(() => review({ closing: 13001 }), "settlement_balance");
  await reject(() => review({ returns: [pair, pair] }), "duplicate_adjustment");
  await reject(() => review({ refunds: [adjustment, adjustment] }), "duplicate_adjustment");
  await reject(
    () => review({ returns: [{ deposit: pair.deposit, returned: parts[0].refundOf }] }),
    "duplicate_adjustment",
  );
  await reject(
    () => review({ refunds: [{ ...pair.deposit, parts: [{ ...parts[0], amount: 1000 }] }] }),
    "refund_target",
  );
  await reject(
    () => review({ refunds: [{ ...receipt, parts: [{ ...parts[1], amount: 5000 }] }] }),
    "refund_limit",
  );
  await reject(
    () => review({ refunds: [{ ...receipt, parts: [{ ...parts[0], evidence: [] }, parts[1]] }] }),
    "refund_evidence_required",
  );
  await reject(() => review({ refunds: [{ ...receipt, parts: parts.slice(1) }] }), "split_total");
  await reject(
    () => review({ returns: [{ ...pair, returned: pair.deposit }] }),
    "settlement_target",
  );
  const applied = await apply(correction);
  assert.equal(applied.refunds.partial, 2);
  assert.equal(applied.refunds.netExpense, 5000);
  assert.equal((await run(correction)).status, "verified");
  await reject(() => review(), "settlement_target");
  assert.deepEqual((await review({ refunds: [] })).adjusted, adjusted.adjusted);
  const removeProof = correct(origins[0], 0, { evidence: [] });
  removeProof.correction.bank = "토스";
  await reject(() => run(removeProof), "refund_evidence_required");
  await reject(async () => {
    await c.query("UPDATE public.accounting_transactions SET evidence_file_ids='{}' WHERE id=$1", [
      origins[0],
    ]);
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
  }, "Refund origin or total mismatch");
  await reject(async () => {
    await c.query(
      "UPDATE public.accounting_entries SET evidence_file_ids='{}' WHERE transaction_id=$1",
      [receipt.transactionId],
    );
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
  }, "Refund origin or total mismatch");
  await c.query("ROLLBACK TO cross_bank; RELEASE cross_bank");
  mark("review-settlement");
  const mixed = bank("05", 85000, 93000);
  const allocations = [
    { userId: first, year: 2026, amount: 30000 },
    { userId: second, year: 2027, amount: 50000 },
  ];
  const splitDues = post(
    [partial, full, mixed],
    [
      {
        ...key(mixed),
        entries: [
          { kind: "수입", amount: 5000, category: "기타수입" },
          { kind: "수입", amount: 30000, category: "회비수입", duesYear: 2026 },
          { kind: "수입", amount: 50000, category: "회비수입", duesYear: 2027 },
        ],
        allocations,
      },
    ],
  );
  const misYear = structuredClone(splitDues);
  misYear.classifications[0].allocations[0].year = 2027;
  await reject(() => run(misYear), "allocation_total");
  const previewDues = await run(splitDues);
  assert.equal(previewDues.existing, 1);
  assert.equal(previewDues.missing, 1);
  await reject(() => run(splitDues, "apply", "a".repeat(64)), "preview_changed");
  // Simulate failure after receipt + postings, before commit, without any provider.
  const broken = {
    query: (sql, args) => {
      if (sql.includes("INSERT INTO public.accounting_postings")) throw Error("simulated_failure");
      return c.query(sql, args);
    },
  };
  await reject(
    () => processPosting(broken, envelope(splitDues, "apply", previewDues.confirmation)),
    "simulated_failure",
  );
  assert.equal((await c.query("SELECT count(*)::int n FROM public.dues_receipts")).rows[0].n, 0);
  assert.equal((await run(splitDues, "verify")).status, "not_recorded");
  await apply(splitDues);
  mark("rollback-and-missing-suffix");
  const mixedId = await txId(splitDues);
  const oldKeys = async () =>
    (
      await c.query(
        "SELECT dues_receipt_id,dues_allocation_key FROM public.payments ORDER BY dues_allocation_key",
      )
    ).rows;
  const keys = await oldKeys();
  const adj = correct(mixedId, 1, {
    entries: [{ amount: 10000 }, { amount: 25000 }, {}],
    allocations: [{ ...allocations[0], amount: 25000 }, allocations[1]],
  });
  await apply(adj);
  assert.deepEqual(await oldKeys(), keys);
  assert.equal(
    (await c.query("SELECT sum(amount)::int AS total FROM public.payments")).rows[0].total,
    75000,
  );
  assert.equal(
    (
      await c.query(
        "SELECT count(*)::int AS n FROM public.accounting_postings WHERE transaction_id=$1",
        [mixedId],
      )
    ).rows[0].n,
    2,
  );
  mark("mixed-dues-and-preserved-keys");
  const ledger = async () => (await c.query(adminDuesLedgerSql(false))).rows[0];
  const reportYear = (report, year) => report.years.find((y) => y.year === year);
  const unidentified = bank("06", 10000, 103000);
  const uncertain = post([mixed, unidentified], [{ ...key(unidentified), category: "회비수입" }]);
  const unresolved = await run(uncertain);
  assert.equal(unresolved.pending, 1);
  assert.equal(unresolved.receipts.added, 0);
  await c.query("SAVEPOINT unresolved");
  const beforePending = await ledger();
  await apply(uncertain);
  assert.deepEqual(await ledger(), beforePending);
  await c.query("ROLLBACK TO unresolved; RELEASE unresolved");
  await reject(
    () =>
      run(
        post(
          [mixed, unidentified],
          [
            {
              ...key(unidentified),
              entries: [
                {
                  kind: "수입",
                  amount: 10000,
                  category: "회비수입",
                  duesYear: 2026,
                  pending: "year",
                },
              ],
              unallocatedYear: 2026,
            },
          ],
        ),
      ),
    "unconfirmed_dues",
  );
  const un = post(
    [mixed, unidentified],
    [{ ...key(unidentified), category: "회비수입", unallocatedYear: 2026 }],
  );
  await reject(
    () =>
      run(
        post(
          [mixed, unidentified],
          [{ ...key(unidentified), category: "회비수입", uuid: first, unallocatedYear: 2026 }],
        ),
      ),
    "dues_confirmation",
  );
  assert.equal((await apply(un)).unallocated, 1);
  const unId = await txId(un);
  assert.equal((await c.query("SELECT count(*)::int n FROM public.payments")).rows[0].n, 2);
  const originalReceipt = async () =>
    (
      await c.query(
        "SELECT receipt_id FROM public.accounting_receipt_links WHERE transaction_id=$1",
        [unId],
      )
    ).rows[0].receipt_id;
  const receiptId = await originalReceipt();
  const beforeAllocation = await ledger();
  const unknown = reportYear(beforeAllocation, 2026);
  assert.deepEqual(
    unknown.payers.filter((p) => p.kind === "unallocated"),
    [{ kind: "unallocated", label: "성명불상", count: 1, amount: 10000 }],
  );
  assert.equal(unknown.amount, 35000);
  assert.equal(unknown.memberAmount, 25000);
  assert.equal(unknown.memberPaymentCount, 1);
  assert.equal(unknown.payerCount, 1);
  assert.deepEqual(beforeAllocation.members, beforePending.members);
  assert.deepEqual(reportYear(beforeAllocation, 2027), reportYear(beforePending, 2027));
  await apply(correct(unId, 1, { allocations: [{ userId: first, amount: 10000, year: 2026 }] }));
  assert.equal(await originalReceipt(), receiptId);
  const afterAllocation = await ledger();
  const allocated = reportYear(afterAllocation, 2026);
  assert.equal(
    allocated.payers.some((p) => p.kind === "unallocated"),
    false,
  );
  assert.equal(allocated.amount, unknown.amount);
  assert.equal(allocated.memberAmount, 35000);
  assert.equal(allocated.payerCount, 1);
  assert.equal(allocated.memberPaymentCount, 2);
  assert.equal(afterAllocation.members.length, beforeAllocation.members.length);
  assert.equal(afterAllocation.members.find((m) => m.label === "시험갑").amounts[2026], 35000);
  mark("admin-receipt-reallocation");
  const next = bank("07", 3000, 106000);
  next.description = "1기시험갑회비";
  const inferred = await run(post([unidentified, next]));
  assert.equal(inferred.receipts.added, 1);
  next.bankMemo = "선납";
  assert.equal((await run(post([unidentified, next]))).pending, 1);
  const unchanged = await run(post([unidentified]));
  assert.equal(unchanged.status, "matched");
  assert.equal(unchanged.changed, 0);
  await c.query("UPDATE public.payments SET user_id=NULL WHERE user_id=$1", [first]);
  await reject(
    () => run(correct(unId, 2, { allocations: [{ userId: first, amount: 10000, year: 2026 }] })),
    "protected_allocation",
  );
  const disconnected = await ledger();
  const detached = reportYear(disconnected, 2026);
  assert.deepEqual(detached.payers, [
    { kind: "detached", label: "회원 연결 해제", count: 2, amount: 35000 },
  ]);
  assert.equal(detached.amount, allocated.amount);
  assert.equal(detached.memberAmount, 0);
  assert.equal(detached.memberPaymentCount, 0);
  assert.equal(detached.payerCount, 0);
  assert.equal(disconnected.members.length, 1);
  mark("unallocated-and-detached");
  assert.equal(
    (
      await c.query(`SELECT count(*)::int n FROM public.accounting_postings
    WHERE before_values::text LIKE '%PRIVATE%' OR after_values::text LIKE '%PRIVATE%'
       OR after_values::text LIKE '%SYNTHETIC_BANK%'`)
    ).rows[0].n,
    0,
  );
  const notes = (
    await c.query(
      "SELECT line_no,description,memo FROM public.accounting_office_notes WHERE transaction_id=$1 ORDER BY line_no NULLS FIRST",
      [original],
    )
  ).rows;
  assert.equal(notes[0].memo, "PRIVATE_MEMO");
  assert.equal(notes[1].memo, "PRIVATE_NEW");
  mark("private-notes");
  await c.query("SET CONSTRAINTS ALL IMMEDIATE");
}

// Drop the reply between the posting service and the caller, after PostgreSQL
// commits. Keep the same backend solely to retain the session's temporary tables.
async function responseLoss(raw) {
  phase = "temporary-fixture";
  const c = {
    query(sql, args) {
      const temporary = sql
        .replaceAll("CREATE TABLE public.", "CREATE TEMP TABLE public.")
        .replaceAll("public.", "pg_temp.");
      return raw.query(temporary, args);
    },
  };
  await raw.query("BEGIN");
  await raw.query("SET search_path = pg_catalog, pg_temp");
  await createTrial(c);
  const { first, anchor, expense } = await fixture(c);
  const relations = await raw.query(
    "SELECT oid FROM pg_class WHERE relnamespace=pg_my_temp_schema() AND relkind='r' AND relpersistence='t'",
  );
  assert.equal(relations.rowCount, 9);
  await raw.query("COMMIT");
  const deposit = bank("03", 30000, 31000);
  const batch = post(
    [anchor, expense, deposit],
    [{ ...key(deposit), category: "회비수입", uuid: first, duesYear: 2026 }],
  );
  const read = async (request, mode = "verify") => {
    await raw.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const result = await processPosting(c, envelope(request, mode));
    assert.equal(result.changed, 0);
    await raw.query("COMMIT");
    return result;
  };
  async function loseReply(request, count) {
    const preview = await read(request, "preview");
    assert.equal(preview.missing, count);
    let sends = 0;
    const send = async (packet) => {
      assert.equal(++sends, 1);
      await raw.query("BEGIN");
      const result = await processPosting(c, packet);
      assert.equal(result.changed, count);
      await raw.query("COMMIT");
      return undefined;
    };
    await assert.rejects(
      handoffPosting("manual", envelope(request, "apply", preview.confirmation), undefined, send),
      /^Error: unconfirmed$/,
    );
    assert.equal(sends, 1);
    const saved = await read(request);
    assert.equal(saved.status, "verified");
    assert.equal(saved.recorded, count);
  }
  phase = "post-response-loss";
  assert.equal((await read(batch)).status, "not_recorded");
  await loseReply(batch, 2);
  assert.equal((await read(post([anchor, expense, deposit]))).status, "matched");
  const {
    rows: [stored],
  } = await c.query("SELECT transaction_id AS id FROM public.accounting_receipt_links");
  const correction = correct(stored.id, 1, { evidence: ["fixture-proof"] });
  phase = "correction-response-loss";
  await loseReply(correction, 1);
  const old = await read(batch);
  assert.equal(old.status, "superseded");
  assert.equal(old.superseded, 1);
  assert.equal((await read(correction)).status, "verified");
  const { rows } = await c.query(`SELECT
    (SELECT count(*)::int FROM public.accounting_transactions) AS tx,
    (SELECT count(*)::int FROM public.accounting_entries) AS lines,
    (SELECT count(*)::int FROM public.accounting_postings) AS postings,
    (SELECT count(*)::int FROM public.dues_receipts) AS receipts,
    (SELECT count(*)::int FROM public.payments) AS allocations,
    (SELECT sum(amount)::int FROM public.payments) AS paid,
    (SELECT sum(amount)::int FROM public.accounting_entries) AS balance`);
  assert.deepEqual(rows, [
    { tx: 3, lines: 3, postings: 3, receipts: 1, allocations: 1, paid: 30000, balance: 31000 },
  ]);
  return relations.rows.map((r) => r.oid);
}

// Exercise the connector's actual dispatch without running a shell, app, bank,
// Google tool, ledger writer or notification. Only the no-echo command is accepted.
async function connector() {
  const runSource = await source(
    "../../.agents/skills/dgkma-ibk-quick-ledger/scripts/connected-ledger.js",
  );
  const id = randomUUID();
  const inquiry = windowOf([bank("00", 1, 1)]);
  for (const scheduled of [true, false]) {
    let sent = 0;
    const tools = {
      async exec_command({ cmd }) {
        assert.ok(cmd.startsWith("stty -echo -icanon && exec node "));
        assert.ok(
          cmd.endsWith(
            scheduled
              ? "dgkma-automation-daily.mjs --development-posting"
              : "accounting-posting.mjs --manual",
          ),
        );
        assert.ok(!cmd.includes("PRIVATE"));
        return { session_id: 1, output: "READY" };
      },
      async write_stdin({ chars }) {
        sent++;
        const msg = JSON.parse(chars);
        assert.equal(msg.request.requestId, id);
        assert.equal(msg.request.channel, scheduled ? "scheduled" : "manual");
        assert.equal(msg.mode, "preview");
        return { exit_code: 0, output: '{"target":"development-db","status":"preview"}' };
      },
    };
    const run = new Function("tools", "store", "load", "ALL_TOOLS", runSource)(
      tools,
      () => assert.fail(),
      () => ({ inquiry }),
      [],
    );
    const args = {
      phase: "db-preview",
      target: "development-db",
      production: false,
      space: "1",
      ...(scheduled ? { dailyRequestId: id } : { requestId: id }),
    };
    assert.equal((await run(args)).status, "preview");
    for (const bad of [
      { production: true },
      { phase: "audit" },
      { phase: "recover-zero" },
      { onboarding: true },
      { target: "typo" },
    ])
      await assert.rejects(run({ ...args, ...bad }));
    assert.equal(sent, 1);
  }
  mark("connector-routing");
}

async function test() {
  const options = developmentDbConfig();
  const args = process.argv.slice(2);
  assert.ok(!args.length || (args.length === 1 && args[0] === "--response-loss"));
  if (process.env.REPL_ID !== "dc5e5541-525b-4ad6-b914-2d2db70cb4a9") throw Error("workspace");
  const peer = new pg.Client(options);
  let raw = new pg.Client(options);
  let closed = false;
  try {
    await raw.connect();
    await peer.connect();
    assert.equal((await raw.query("SELECT current_database() AS db")).rows[0].db, "heliumdb");
    const limits = "SET lock_timeout='3s';SET statement_timeout='15s'";
    await raw.query(limits);
    const c = {
      query(sql, params) {
        // Redirect SQL and all fully-qualified references inside trigger bodies.
        return raw.query(sql.replaceAll("public.", schema + "."), params);
      },
    };
    await raw.query("BEGIN");
    await raw.query("CREATE SCHEMA " + schema);
    await createTrial(c);
    await exercise(c, peer);
    await connector();
    if (args.length) {
      phase = "disconnect-before-commit";
      const pending = await c.query("SELECT count(*)::int AS n FROM public.accounting_postings");
      assert.ok(pending.rows[0].n > 0);
      const oldPid = raw.processID;
      assert.ok(Number.isInteger(oldPid));
      // The unfinished transaction and all its objects belong to this test.
      await raw.end();
      raw = new pg.Client(options);
      await raw.connect();
      assert.notEqual(raw.processID, oldPid);
      assert.equal((await raw.query("SELECT current_database() AS db")).rows[0].db, "heliumdb");
      await raw.query(limits);
      for (let i = 0; i < 20; i++) {
        const active = await raw.query("SELECT 1 FROM pg_stat_activity WHERE pid=$1", [oldPid]);
        if (!active.rowCount) break;
        assert.ok(i < 19, "old_connection_active");
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    } else {
      await raw.query("ROLLBACK");
    }
    const { rows } = await raw.query("SELECT to_regnamespace($1) IS NULL AS gone", [schema]);
    assert.equal(rows[0].gone, true);
    if (args.length) {
      mark("disconnect-before-commit");
      const oids = await responseLoss(raw);
      await raw.end();
      closed = true;
      for (let i = 0; i < 20; i++) {
        const gone = await peer.query(
          "SELECT count(*)::int AS n FROM pg_class WHERE oid=ANY($1::oid[])",
          [oids],
        );
        if (gone.rows[0].n === 0) break;
        assert.ok(i < 19, "temporary_cleanup");
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      mark("post-and-correction-response-loss");
    }
  } finally {
    await Promise.allSettled(closed ? [peer.end()] : [raw.end(), peer.end()]);
  }
  console.log(JSON.stringify({ schemaRemoved: true, checks: passed }));
}
test().catch((error) => {
  // No values, SQL, member keys or credentials in diagnostics.
  const line = error.stack
    ?.split("\n")
    .find((s) => s.includes("check-accounting-posting.mjs:"))
    ?.match(/mjs:(\d+)/)?.[1];
  const safe = /^[a-z_]+$/.test(error.message) ? error.message : (error.code ?? "error");
  console.error(JSON.stringify({ phase, line, safe }));
  process.exitCode = 1;
});
