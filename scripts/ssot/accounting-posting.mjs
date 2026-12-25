import { isDeepStrictEqual as equal } from "node:util";
import { pathToFileURL } from "node:url";
import { developmentClient } from "../lib/dues-db-preview.mjs";
import { stableKey } from "../lib/dues-source.mjs";
import {
  PostingError,
  check,
  digest,
  fields,
  journal,
  key,
  parseRequest,
} from "./accounting-input.mjs";
import { checkReceipts, planReceipt, postReceipts, receiptContext } from "./accounting-receipt.mjs";
import { reviewSettlement } from "./accounting-settlement.mjs";

function lockUsersAndTables(client) {
  // The existing dues synchronizer and membership termination acquire users
  // before payments. Do not wait for a member lock while holding payments.
  return client.query(
    "LOCK TABLE public.users IN SHARE MODE NOWAIT; " +
      "LOCK TABLE public.dues_receipts,public.payments,public.accounting_transactions," +
      "public.accounting_entries,public.accounting_receipt_links,public.accounting_entry_history," +
      "public.accounting_office_notes,public.accounting_postings IN SHARE ROW EXCLUSIVE MODE NOWAIT",
  );
}

async function bankRows(client, bank) {
  const { rows } = await client.query(
    `
    SELECT t.id,t.bank_alias AS bank,t.bank_reference AS reference,
      t.occurred_on::text||' '||t.occurred_time::text AS at,t.amount,t.balance,
      t.source_row IS NOT NULL AS legacy, t.evidence_file_ids AS evidence,
      l.receipt_id AS "receiptKey",
      coalesce((SELECT max(revision) FROM public.accounting_postings p WHERE p.transaction_id=t.id),0) AS revision
    FROM public.accounting_transactions t
      LEFT JOIN public.accounting_receipt_links l ON t.id=l.transaction_id
    WHERE t.bank_alias=$1 ORDER BY t.occurred_on,t.occurred_time,t.source_row,t.imported_at,t.id`,
    [bank],
  );
  return rows.map((r) => ({ ...r, amount: Number(r.amount), balance: Number(r.balance) }));
}

async function currentJournal(client, tx, ctx) {
  const { rows } = await client.query(
    `
    SELECT e.line_no AS line,e.entry_kind AS kind,e.amount,e.category,e.dues_year AS "duesYear",
      e.evidence_file_ids AS evidence,e.pending_code AS pending,n.description AS content,n.memo,
      CASE WHEN e.refund_transaction_id IS NOT NULL THEN
        jsonb_build_object('transactionId',e.refund_transaction_id,'line',e.refund_line_no)
      END AS "refundOf"
    FROM public.accounting_entries e LEFT JOIN public.accounting_office_notes n USING (transaction_id,line_no)
    WHERE e.transaction_id=$1 ORDER BY e.line_no`,
    [tx.id],
  );
  const office = (
    await client.query(
      "SELECT description AS content,memo FROM public.accounting_office_notes WHERE transaction_id=$1 AND line_no IS NULL",
      [tx.id],
    )
  ).rows[0] ?? { content: null, memo: null };
  const entries = rows.map((r) => ({ ...r, amount: Number(r.amount) }));
  const receipt = ctx.byId.get(tx.receiptKey) ?? null;
  check(!tx.receiptKey || receipt, "missing_receipt");
  return { entries, evidence: tx.evidence, office, receipt };
}

function accountKey(bank, row) {
  return stableKey("direct-bank", [bank, row.reference ?? key(row)]);
}

// Treat a matching prefix as already booked, never as a new correction.
// A gap inside the existing journal is not an appendable suffix.
async function planned(client, parsed, history, ctx) {
  const { bank, correction, rows, manual, classified } = parsed;
  if (correction) {
    const tx = history.find((t) => t.id === correction.transactionId);
    check(tx && tx.revision === correction.revision, "stale_revision");
    const prior = await currentJournal(client, tx, ctx);
    const patch = correction.patch;
    const next = journal(tx, patch, { ...prior, legacy: tx.legacy });
    const receipt = planReceipt(tx, next.entries, patch, ctx);
    check(!equal({ ...next, receipt }, prior), "unchanged");
    return [{ tx, prior, next, receipt }];
  }
  const items = [];
  const start = history.findIndex((tx) => key(tx) === key(rows[0]));
  check(start >= 0, "anchor_missing");
  for (const [i, row] of rows.entries()) {
    const existing = history[start + i];
    const same = history.filter(
      (t) => key(t) === key(row) || (row.reference && row.reference === t.reference),
    );
    if (existing) {
      check(
        same.length === 1 &&
          existing === same[0] &&
          key(existing) === key(row) &&
          existing.reference === row.reference,
        "overlap_conflict",
      );
      if (i > 0) {
        const prior = await currentJournal(client, existing, ctx);
        if (!existing.legacy)
          check(
            prior.office.content === (row.description || null) &&
              prior.office.memo === (row.bankMemo || null),
            "bank_text_conflict",
          );
        if (manual.has(key(row))) {
          const patch = classified(row, manual.get(key(row)), ctx.known);
          const next = journal(row, patch);
          const receipt = planReceipt(existing, next.entries, patch, ctx);
          check(equal({ ...next, receipt }, prior), "explicit_correction_required");
        }
      }
      continue;
    }
    check(!same.length, "duplicate_or_ambiguous");
    const tx = { ...row, bank, id: accountKey(bank, row), receiptKey: null, revision: 0 };
    const patch = classified(row, manual.get(key(row)), ctx.known);
    const next = journal(tx, patch);
    const receipt = planReceipt(tx, next.entries, patch, ctx);
    items.push({ tx, next, receipt, prior: null });
  }
  return items;
}

function snapshot(book) {
  if (!book) return null;
  const { entries, evidence, receipt } = book;
  return {
    entries: entries.map((line) => ({
      line: line.line,
      kind: line.kind,
      amount: line.amount,
      category: line.category,
      duesYear: line.duesYear,
      evidence: line.evidence,
      pending: line.pending,
      refundOf: line.refundOf,
    })),
    evidence,
    receipt: receipt && {
      id: receipt.receiptKey,
      amount: receipt.amount,
      unallocatedYear: receipt.unallocatedYear,
      allocations: receipt.allocations
        .map((a) => ({
          key: a.allocationKey,
          year: a.year,
          amount: a.amount,
          // Keep the audit independent of member names and raw roster keys.
          member: a.userId ? digest([receipt.receiptKey, a.userId]) : null,
        }))
        .sort((a, b) => a.key.localeCompare(b.key)),
    },
  };
}
const note = (record) => ({ content: record?.content ?? null, memo: record?.memo ?? null });
function changedNotes(prior, next) {
  return [next.office, ...next.entries].flatMap((row, i) => {
    const old = note(i ? prior?.entries[i - 1] : prior?.office);
    const names = Object.keys(old).filter((k) => old[k] !== row[k]);
    return names.length ? [{ line: i || null, fields: names }] : [];
  });
}

async function setNote(client, id, lineNo, before, after) {
  if (equal(note(before), note(after))) return;
  check(after.content || after.memo, "empty_note_review");
  await client.query(
    `INSERT INTO public.accounting_office_notes(transaction_id,line_no,description,memo)
    VALUES ($1,$2,$3,$4) ON CONFLICT(transaction_id,line_no)
    DO UPDATE SET description=excluded.description,memo=excluded.memo`,
    [id, lineNo, after.content, after.memo],
  );
}

async function saveItem(client, input, inputHash, { tx, prior, next, receipt }) {
  if (!prior) {
    await client.query(
      `INSERT INTO public.accounting_transactions
      (id,bank_alias,bank_reference,occurred_on,occurred_time,amount,balance,evidence_file_ids)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        tx.id,
        tx.bank,
        tx.reference,
        tx.at.slice(0, 10),
        tx.at.slice(11),
        tx.amount,
        tx.balance,
        next.evidence,
      ],
    );
  } else if (!equal(prior.evidence, next.evidence)) {
    await client.query(
      "UPDATE public.accounting_transactions SET evidence_file_ids=$2 WHERE id=$1",
      [tx.id, next.evidence],
    );
  }
  await setNote(client, tx.id, null, prior?.office, next.office);
  for (const e of next.entries) {
    await client.query(
      `INSERT INTO public.accounting_entries
      (transaction_id,line_no,amount,entry_kind,category,dues_year,evidence_file_ids,pending_code,refund_transaction_id,refund_line_no)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT (transaction_id,line_no) DO UPDATE SET
      amount=excluded.amount,entry_kind=excluded.entry_kind,category=excluded.category,
      dues_year=excluded.dues_year,evidence_file_ids=excluded.evidence_file_ids,pending_code=excluded.pending_code,
      refund_transaction_id=excluded.refund_transaction_id,refund_line_no=excluded.refund_line_no`,
      [
        tx.id,
        e.line,
        e.amount,
        e.kind,
        e.category,
        e.duesYear,
        e.evidence,
        e.pending,
        e.refundOf?.transactionId ?? null,
        e.refundOf?.line ?? null,
      ],
    );
    await setNote(client, tx.id, e.line, prior?.entries[e.line - 1], e);
  }
  if (receipt && !tx.receiptKey)
    await client.query(
      "INSERT INTO public.accounting_receipt_links (transaction_id,receipt_id) VALUES ($1,$2)",
      [tx.id, receipt.receiptKey],
    );
  await client.query(
    `INSERT INTO public.accounting_postings
    (request_id,transaction_id,revision,input_digest,channel,operation,actor,reason,before_values,after_values)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      input.requestId,
      tx.id,
      tx.revision + 1,
      inputHash,
      input.channel,
      input.operation,
      input.actor,
      input.reason,
      snapshot(prior),
      { ...snapshot({ ...next, receipt }), notes: changedNotes(prior, next) },
    ],
  );
}

// Calculate the cumulative refund and net cost even when an existing pair changes.
async function checkRefunds(client, items, channel) {
  const pairs = new Map();
  const remember = (p) => pairs.set(p.transactionId + ":" + p.line, p);
  for (const { tx, prior, next } of items) {
    for (const e of [...(prior?.entries ?? []), ...next.entries]) {
      if (e.refundOf) remember(e.refundOf);
      if (prior && e.kind === "지출" && e.amount < 0) {
        remember({ transactionId: tx.id, line: e.line });
      }
    }
  }
  const result = { pairs: 0, full: 0, partial: 0, refunded: 0, netExpense: 0 };
  const origins = [];
  const selected = items.map((i) => i.tx.id);
  for (const p of pairs.values()) {
    const original = items.find((i) => i.tx.id === p.transactionId);
    const {
      rows: [expense],
    } = await client.query(
      `SELECT e.entry_kind,e.amount,t.bank_alias,t.amount AS gross,
      t.evidence_file_ids || e.evidence_file_ids AS evidence,
      t.occurred_on::text||' '||t.occurred_time::text AS at
      FROM public.accounting_entries e JOIN public.accounting_transactions t ON t.id=e.transaction_id
      WHERE e.transaction_id=$1 AND e.line_no=$2`,
      [p.transactionId, p.line],
    );
    const line = original?.next.entries[p.line - 1];
    const amount = line?.amount ?? Number(expense?.amount);
    const bank = original?.tx.bank ?? expense?.bank_alias;
    const at = original?.tx.at ?? expense?.at;
    const gross = original?.tx.amount ?? Number(expense?.gross);
    const proof = original
      ? [...original.next.evidence, ...(line?.evidence ?? [])]
      : expense?.evidence;
    // Re-check earlier refunds too when the payment's amount or evidence changes.
    const { rows: linked } = await client.query(
      `SELECT t.bank_alias AS bank, r.amount, r.evidence_file_ids AS evidence
       FROM public.accounting_entries r JOIN public.accounting_transactions t ON t.id=r.transaction_id
       WHERE r.refund_transaction_id=$1 AND r.refund_line_no=$2
       AND NOT(r.transaction_id=ANY($3::uuid[]))`,
      [p.transactionId, p.line, selected],
    );
    for (const i of items) {
      for (const e of i.next.entries) {
        if (!equal(e.refundOf, p)) continue;
        check(i.tx.id !== p.transactionId && at && i.tx.at >= at, "refund_mismatch");
        if (i.tx.bank !== bank) {
          check(channel === "manual" && gross < 0 && i.tx.amount > 0, "manual_refund_only");
          origins.push([p, bank, at, gross, amount, proof]);
        }
        linked.push({ bank: i.tx.bank, amount: e.amount, evidence: e.evidence });
      }
    }
    let refund = 0;
    for (const r of linked) {
      if (r.bank !== bank)
        check(
          r.evidence.some((id) => proof?.includes(id)),
          "refund_evidence_required",
        );
      refund += Number(r.amount);
    }
    if (!refund) continue;
    check(
      (line?.kind ?? expense?.entry_kind) === "지출" && amount < 0 && refund <= -amount,
      "refund_limit",
    );
    result.pairs++;
    result.refunded += refund;
    result.netExpense += -amount - refund;
    if (refund === -amount) result.full++;
    else result.partial++;
  }
  return { result, origins };
}

async function existingRequest(client, id, hash, history, ctx) {
  const { rows } = await client.query(
    `SELECT transaction_id AS id,revision,input_digest AS digest,after_values AS expected
    FROM public.accounting_postings WHERE request_id=$1 ORDER BY transaction_id`,
    [id],
  );
  if (!rows.length) return null;
  let superseded = 0;
  for (const row of rows) {
    check(row.digest === hash, "request_conflict");
    const tx = history.find((t) => t.id === row.id);
    check(tx && tx.revision >= row.revision, "history_missing");
    if (tx.revision > row.revision) {
      superseded++;
      continue;
    }
    const book = await currentJournal(client, tx, ctx);
    const actual = snapshot(book);
    check(equal({ ...actual, notes: row.expected.notes }, row.expected), "journal_recheck");
  }
  return {
    status: superseded ? "superseded" : "verified",
    changed: 0,
    recorded: rows.length,
    superseded,
  };
}

// Caller owns the transaction. No UI session, provider or scheduler is contacted here.
export async function processPosting(client, envelope) {
  fields(envelope, ["target", "mode", "request", "confirmation"]);
  const { target, mode, request, confirmation } = envelope;
  check(
    target === "development-db" && ["preview", "apply", "verify"].includes(mode),
    "target_or_mode",
  );
  const parsed = parseRequest(request);
  const { bank } = parsed;
  const write = mode === "apply";
  const {
    rows: [db],
  } = await client.query("SELECT current_database() AS db,current_user AS role");
  check(db.db === "heliumdb" && db.role === process.env.PGUSER, "wrong_database");
  if (parsed.settlement) {
    check(mode === "verify" && confirmation == null, "settlement_read_only");
    const { items, ...report } = await reviewSettlement(client, parsed.settlement);
    const { result: refunds } = await checkRefunds(client, items, request.channel);
    return { status: "verified", changed: 0, ...report, refunds };
  }
  if (parsed.lookup) {
    check(mode === "verify", "lookup_read_only");
    const found = (await bankRows(client, bank)).filter(
      (t) =>
        key(t) === key(parsed.lookup) &&
        (parsed.lookup.reference === null || parsed.lookup.reference === t.reference),
    );
    check(found.length === 1, "lookup_not_unique");
    const { id: transactionId, revision } = found[0];
    const { rows: lines } = await client.query(
      "SELECT line_no AS line,pending_code AS pending FROM public.accounting_entries WHERE transaction_id=$1 ORDER BY line_no",
      [transactionId],
    );
    return { status: "matched", transactionId, revision, lines, changed: 0 };
  }
  const hash = digest(request);
  if (write) {
    check(
      typeof confirmation === "string" && /^[0-9a-f]{64}$/.test(confirmation),
      "confirmation_required",
    );
    const {
      rows: [lock],
    } = await client.query(
      "SELECT pg_try_advisory_xact_lock(hashtext('dgkma-accounting'),hashtext($1)) AS account, " +
        "pg_try_advisory_xact_lock(hashtext('dgkma-request'),hashtext($2)) AS request",
      [bank, request.requestId],
    );
    check(lock.account && lock.request, "busy");
    await lockUsersAndTables(client);
  }
  const history = await bankRows(client, bank);
  const ctx = await receiptContext(client, bank);
  const done = await existingRequest(client, request.requestId, hash, history, ctx);
  if (done) return done;
  const items = await planned(client, parsed, history, ctx);
  const missing = items.length;
  const existing = parsed.rows ? parsed.rows.length - 1 - missing : 0;
  if (mode === "verify")
    return { status: missing ? "not_recorded" : "matched", existing, missing, changed: 0 };
  if (!missing) return { status: "matched", existing, missing, changed: 0 };
  const { result: refunds, origins } = await checkRefunds(client, items, request.channel);
  const fingerprint = digest([target, hash, items, refunds, origins]);
  if (write) check(fingerprint === confirmation, "preview_changed");
  const receipts = await postReceipts(client, items, ctx, write);
  const facts = {
    existing,
    missing,
    receipts,
    refunds,
    pending: items.flatMap((i) => i.next.entries).filter((e) => e.pending).length,
    unallocated: items.filter((i) => i.receipt?.unallocatedYear).length,
    lines: items.reduce((n, i) => n + i.next.entries.length, 0),
  };
  if (!write) return { status: "preview", ...facts, confirmation: fingerprint, changed: 0 };
  await client.query(
    "SELECT set_config('dgkma.accounting_actor',$1,true),set_config('dgkma.accounting_reason',$2,true)",
    [request.actor, request.reason],
  );
  for (const item of items) await saveItem(client, request, hash, item);
  await client.query("SET CONSTRAINTS ALL IMMEDIATE");
  const refreshed = await receiptContext(client, bank);
  checkReceipts(refreshed.state, items);
  const after = await bankRows(client, bank);
  const seen = await existingRequest(client, request.requestId, hash, after, refreshed);
  check(seen?.status === "verified" && seen.recorded === missing, "journal_recheck");
  for (const { tx, next } of items) {
    const stored = after.find((t) => t.id === tx.id);
    check(
      stored && key(tx) === key(stored) && tx.reference === stored.reference,
      "transaction_recheck",
    );
    const book = await currentJournal(client, stored, refreshed);
    check(equal(next.office, book.office) && equal(next.entries, book.entries), "notes_recheck");
  }
  return { status: "applied", ...facts, missing: 0, changed: missing };
}

export async function executePosting(envelope) {
  const write = envelope?.mode === "apply";
  const client = developmentClient({ write });
  await client.connect();
  let result;
  try {
    await client.query(write ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    result = await processPosting(client, envelope);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await client.end();
  }
  if (result.status === "applied") {
    const checkResult = await executePosting({ ...envelope, mode: "verify" });
    check(
      checkResult.status === "verified" && checkResult.recorded === result.changed,
      "receipt_unconfirmed",
    );
    result.verified = true;
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let applying = false;
  try {
    check(process.argv.length === 3 && process.argv[2] === "--worker", "bad_command");
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      check(size <= 4 * 1024 * 1024, "too_large");
      chunks.push(chunk);
    }
    const envelope = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    applying = envelope?.mode === "apply";
    const data = await executePosting(envelope);
    console.log(JSON.stringify({ target: "development-db", ...data }));
  } catch (e) {
    // Never print provider, SQL or request data. A transport failure may follow COMMIT.
    console.log(
      JSON.stringify({
        target: "development-db",
        status: "blocked",
        reason:
          e instanceof PostingError
            ? e.message
            : e?.code === "55P03"
              ? "busy"
              : applying
                ? "verify_before_retry"
                : "check_input_or_db",
      }),
    );
  }
}
