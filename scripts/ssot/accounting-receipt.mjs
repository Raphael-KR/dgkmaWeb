import { isDeepStrictEqual as equal } from "node:util";
import { eligible, applyChanges, readState } from "../lib/dues-sync-development.mjs";
import { stableKey } from "../lib/dues-source.mjs";
import { check, dues } from "./accounting-input.mjs";

const clock = (tx) => tx.at.replace(" ", "T") + "+09:00";
const compact = (v) =>
  String(v ?? "")
    .normalize("NFKC")
    .replace(/\s+/g, "");
const identity = (a) => [a.userId, a.year, a.amount, a.allocationKey];
const sorted = (a) => a.map(identity).sort((a, b) => a[3].localeCompare(b[3]));

// Only a previously confirmed, unambiguous cohort + roster name can be inferred.
export async function receiptContext(client, bank) {
  const state = await readState(client);
  const used = new Set();
  const byId = new Map();
  const byTime = new Map();
  for (const r of state.byId.values()) {
    for (const p of r.payments.values()) if (p.userId) used.add(p.userId);
    const allocations = Array.from(
      r.payments.values(),
      ({ allocationKey, userId, year, amount }) => ({ allocationKey, userId, year, amount }),
    );
    byId.set(r.id, {
      receiptKey: r.id,
      amount: r.amount,
      unallocatedYear: r.unallocatedYear,
      allocations,
    });
    for (const s of r.sourceRows)
      if (compact(s.account).replace(/은행$/, "") === bank) {
        if (!byTime.has(s.occurredAt)) byTime.set(s.occurredAt, new Set());
        byTime.get(s.occurredAt).add(r.id);
      }
  }
  const { rows } = await client.query(
    "SELECT id,generation,alumni_name AS name,alumni_status AS status,department FROM public.users WHERE alumni_name IS NOT NULL",
  );
  const known = new Map();
  for (const u of rows) {
    const match = /^(?:졸업\s*)?0*(\d+)\s*기?$/.exec(String(u.generation).trim());
    if (!match || u.department === "대학원") continue;
    const label = Number(match[1]) + "기 " + u.name;
    const k = compact(label) + "회비";
    const allowed = used.has(u.id) && !["동문회 탈퇴자", "사망"].includes(u.status);
    known.set(k, !known.has(k) && allowed ? { id: u.id, label } : null);
  }
  return { state, known, byId, byTime };
}

export function planReceipt(tx, entries, patch, ctx) {
  const stored = ctx.state.byId.get(tx.receiptKey);
  const old = ctx.byId.get(tx.receiptKey);
  check(!tx.receiptKey || old, "missing_receipt");
  const info = dues(entries, patch, old);
  if (!info) return null;
  check(tx.amount >= info.amount && tx.amount <= 2147483647, "receipt_gross");
  const taken = new Set();
  const receiptKey = old?.receiptKey ?? stableKey("direct-receipt", [tx.id]);
  if (!old) {
    check(!ctx.byId.has(receiptKey) && !ctx.byTime.has(clock(tx)), "unlinked_receipt_review");
  } else {
    check(
      stored.receivedOn === tx.at.slice(0, 10) &&
        stored.bankAmount === tx.amount &&
        stored.sourceRows.every(
          (s) => s.occurredAt === clock(tx) && (s.balance == null || s.balance === tx.balance),
        ),
      "receipt_anchor",
    );
  }
  const allocations = info.allocations.map((a, i) => {
    // Reuse the existing allocation when a member is split across years.
    // More than one possible match requires the actual prior key.
    const matches =
      old?.allocations.filter(
        (o) => o.userId === a.userId && o.year === a.year && !taken.has(o.allocationKey),
      ) ?? [];
    let allocationKey = a.allocationKey;
    if (allocationKey) check(stored?.payments.has(allocationKey), "unknown_allocation_key");
    else {
      check(matches.length <= 1, "ambiguous_allocation_key");
      allocationKey = matches[0]?.allocationKey;
      if (!allocationKey && old?.allocations.length === 1 && info.allocations.length === 1)
        allocationKey = old.allocations[0].allocationKey;
      allocationKey ??= stableKey("direct-allocation", [receiptKey, a.userId, a.year, i]);
    }
    check(!taken.has(allocationKey), "duplicate_allocation");
    taken.add(allocationKey);
    return { ...a, allocationKey };
  });
  if (old) {
    for (const p of stored.payments.values()) {
      const a = allocations.find((v) => v.allocationKey === p.allocationKey);
      check(
        p.userId &&
          p.status === "ledger_staged" &&
          p.type === "연회비" &&
          (!p.attached || (a && equal(identity(a), identity(p)))),
        "protected_allocation",
      );
      check(a, "allocation_removal_review");
    }
  }
  const next = {
    receiptKey,
    amount: info.amount,
    unallocatedYear: info.unallocatedYear,
    allocations,
  };
  if (
    old &&
    old.amount === next.amount &&
    old.unallocatedYear === next.unallocatedYear &&
    equal(sorted(old.allocations), sorted(allocations))
  )
    return old;
  return next;
}

export async function postReceipts(client, items, ctx, write) {
  const changes = { added: [], corrected: [] };
  for (const { tx, receipt } of items) {
    if (!receipt || receipt === ctx.byId.get(tx.receiptKey)) continue;
    const { amount, unallocatedYear, allocations } = receipt;
    const parts = unallocatedYear
      ? [{ amount, year: unallocatedYear, allocationKey: null }]
      : allocations;
    const sourceRows = parts.map((a) => ({
      occurredAt: clock(tx),
      account: tx.bank,
      balance: tx.balance,
      direction: parts.length > 1 || tx.amount !== amount ? "분개" : "수입",
      amount: a.amount,
      year: a.year,
      allocationKey: a.allocationKey,
      category: "회비수입",
      label: unallocatedYear ? "미배분" : "",
      memberLabel: "",
      memo: a.year + "년도 회비",
    }));
    changes[tx.receiptKey ? "corrected" : "added"].push({
      ...receipt,
      receivedOn: tx.at.slice(0, 10),
      bankAmount: tx.amount,
      sourceRows,
    });
  }
  await eligible(client, changes, ctx.state);
  if (write) await applyChanges(client, changes);
  return { added: changes.added.length, corrected: changes.corrected.length };
}

export function checkReceipts(state, items) {
  for (const { tx, receipt: r } of items) {
    if (!r) continue;
    const stored = state.byId.get(r.receiptKey);
    check(
      stored &&
        r.amount === stored.amount &&
        stored.bankAmount === tx.amount &&
        stored.receivedOn === tx.at.slice(0, 10) &&
        stored.unallocatedYear === r.unallocatedYear &&
        equal(sorted([...stored.payments.values()]), sorted(r.allocations)),
      "receipt_recheck",
    );
  }
}
