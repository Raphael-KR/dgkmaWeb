import { buildDuesReceipts, duesSheetSections, isAnonymous, stableKey } from "./dues-source.mjs";
import { reconcileDuesPivots } from "./dues-pivots.mjs";

export const bankKey = (r) => JSON.stringify([r.account, r.occurredAt]);
const partsKey = (parts) =>
  parts
    .map((v) => JSON.stringify(v))
    .sort()
    .join("\n");

function groupBy(items, key) {
  const buckets = new Map();
  for (const item of items) {
    const k = key(item);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(item);
  }
  return buckets;
}

export function memberIdentity(label) {
  const m = /^(\d+기|대학원)\s+([가-힣]+)\s+정회원(?:\s+.*)?$/.exec(label);
  return m ? { cohort: m[1], name: m[2] } : null;
}

export function uniqueRosterId(identity, sameName) {
  if (!identity) return null;
  const candidates = sameName.filter((r) => {
    if (identity.cohort === "대학원") return r.department === "대학원";
    const generation = /^(?:졸업\s*)?0*(\d+)\s*기?$/.exec(String(r.generation).trim());
    return (
      r.department !== "대학원" &&
      generation &&
      Number(generation[1]) === parseInt(identity.cohort, 10)
    );
  });
  return candidates.length === 1 && !["동문회 탈퇴자", "사망"].includes(candidates[0].state)
    ? candidates[0].id
    : null;
}

function fillConfirmedMembers(rows, review, roster) {
  const known = groupBy(roster, (r) => r.name);
  const inferred = {};
  for (const row of rows) {
    if (Object.hasOwn(row, "ledgerMemberId")) continue;
    const id = memberIdentity(row.label);
    const pivotId = memberIdentity(row.memberLabel);
    if (
      id &&
      pivotId &&
      (id.name !== pivotId.name || id.cohort !== pivotId.cohort) &&
      !Object.hasOwn(review.overrides, row.sourceKey)
    ) {
      throw new Error("내용과 회원별 피벗의 기수·이름이 다릅니다. 회비수입 " + row.sheetRow + "행");
    }
    if (
      row.duplicate ||
      Object.hasOwn(review.members, row.label) ||
      Object.hasOwn(review.overrides, row.sourceKey)
    )
      continue;
    if (!id) continue;
    const match = uniqueRosterId(id, known.get(id.name) ?? []);
    if (match) {
      review.members[row.label] = match;
      inferred[row.label] = match;
    }
  }
  return inferred;
}

// Rebuild only reviewed groups for which the annual ledger proves the entire bank event.
// The old DB receipt ID survives changes to a payer, amount, or the number of splits.
export function prepareDues({ grid, bank, anchors, detached, roster }, originalReview) {
  const { rows, annualPivot, memberPivot } = duesSheetSections(grid);
  const pivots = reconcileDuesPivots(rows, annualPivot, memberPivot);
  if (!pivots.ok) throw new Error(pivots.issues.join("\n"));
  const review = structuredClone(originalReview);
  const secret = Buffer.from(review.keySecret, "hex");
  const dbId = (key) => stableKey("db-receipt", [key], secret);
  const allocationId = (key) => stableKey("db-allocation", [key], secret);
  const singleId = (key) => stableKey("receipt", [key]);
  const oldByBank = groupBy(
    anchors.filter((r) => r.key),
    (r) => r.key,
  );
  const duesByBank = groupBy(rows, bankKey);
  const groupsById = new Map(review.groups.map((g) => [dbId(g.receiptKey), g]));
  const provenRows = new Set(),
    provenIds = new Set(),
    grants = new Map();
  const replacement = [];
  for (const entry of bank) {
    const batch = duesByBank.get(entry.key);
    if (!batch || partsKey(entry.parts) !== partsKey(batch.map((r) => [r.label, r.year, r.amount])))
      continue;
    if (batch.some((r) => r.balance !== null && r.balance !== entry.balance)) continue;
    const existing = oldByBank.get(entry.key) ?? [];
    if (existing.length > 1) continue;
    const old = existing[0];
    // A historical sheet without a per-row account also needs a matching recorded balance.
    if (
      !batch[0].account &&
      !batch.some((r) => r.balance === entry.balance) &&
      !old?.balances.includes(entry.balance) &&
      !(entry.carried && old && batch.length === 1 && old.gross === entry.gross)
    )
      continue;
    if (old && (old.gross !== entry.gross || old.balances.some((v) => v !== entry.balance)))
      continue;
    if (old) provenIds.add(old.id);
    for (const r of batch) provenRows.add(r.sourceKey);
    const reviewed = groupsById.get(old?.id);
    const groupKey =
      reviewed?.receiptKey ??
      (batch.length === 1
        ? singleId(batch[0].sourceKey)
        : stableKey("bank-receipt", [entry.key, entry.gross, entry.balance]));
    const amount = batch.reduce((sum, r) => sum + r.amount, 0);
    if (amount > entry.gross)
      throw new Error("분개가 원입금액을 초과합니다. 연도 장부 " + entry.row + "행");
    if (!batch.some((r) => r.parentReceipt)) {
      const group = { receiptKey: groupKey, sourceKeys: batch.map((r) => r.sourceKey), amount };
      if (amount < entry.gross)
        Object.assign(group, { bankAmount: entry.gross, otherAmount: entry.gross - amount });
      replacement.push(group);
    }
    grants.set(entry.key, {
      oldId: old?.id,
      gross: entry.gross,
      row: entry.row,
      count: batch.length,
      sheetRows: batch.map((r) => r.sheetRow),
    });
  }
  review.groups = review.groups
    .filter(
      (g) => !provenIds.has(dbId(g.receiptKey)) && !g.sourceKeys.every((k) => provenRows.has(k)),
    )
    .concat(replacement);
  review.singles = review.singles.filter(
    (k) => !provenRows.has(k) && !provenIds.has(dbId(singleId(k))),
  );
  // The private review can retain retired keys. Missing bank receipts are checked against the full
  // DB below; a retired allocation override is never transferred to a newly spelled label.
  const sourceKeys = new Set(rows.map((r) => r.sourceKey));
  const allocationIds = new Set(rows.map((r) => allocationId(r.sourceKey)));
  review.overrides = Object.fromEntries(
    Object.entries(review.overrides).filter(([k]) => sourceKeys.has(k)),
  );
  review.unallocated = (review.unallocated ?? []).filter((k) => sourceKeys.has(k));
  review.memberLabelSnapshots = Object.fromEntries(
    Object.entries(review.memberLabelSnapshots ?? {}).filter(([k]) => allocationIds.has(k)),
  );
  const inferred = fillConfirmedMembers(rows, review, roster);
  const result = buildDuesReceipts(rows, review);
  if (result.issues.length) throw new Error([...new Set(result.issues)].slice(0, 12).join("\n"));
  if (result.settledWithoutAccount.length)
    throw new Error(
      "결산 회원 연결 확인 필요. 회비수입 행 " +
        result.settledWithoutAccount.map((r) => r.sheetRow).join(", "),
    );
  const proofs = {};
  for (const receipt of result.receipts) {
    const k = bankKey(receipt.sourceRows[0]),
      grant = grants.get(k);
    if (
      !grant ||
      grant.gross !== receipt.bankAmount ||
      grant.count !== receipt.sourceRows.length ||
      !receipt.sourceRows.every((r) => bankKey(r) === k)
    )
      continue;
    if (grant.oldId) receipt.receiptKey = grant.oldId;
    proofs[receipt.receiptKey] = grant.sheetRows;
  }
  const keys = new Set(result.receipts.map((r) => r.receiptKey));
  if (!keys.size || keys.size !== result.receipts.length)
    throw new Error("원입금 식별자 중복 또는 빈 원장");
  const byMember = new Map(),
    anonymous = new Set(review.unallocated),
    cleared = new Set(detached);
  for (const row of rows) {
    let member;
    if (cleared.has(allocationId(row.sourceKey))) member = "detached";
    else if (Object.hasOwn(row, "ledgerMemberId")) member = row.ledgerMemberId ?? "unallocated";
    else if (anonymous.has(row.sourceKey) || isAnonymous(row)) member = "unallocated";
    else member = review.overrides[row.sourceKey] ?? review.members[row.label];
    if (!member) throw new Error("회원 연결이 없는 회비수입 " + row.sheetRow + "행");
    const k = member.toLowerCase() + "/" + row.year;
    const values = byMember.get(k) ?? { count: 0, amount: 0 };
    values.count++;
    values.amount += row.amount;
    byMember.set(k, values);
  }
  return {
    receipts: result.receipts,
    proofs,
    inferred,
    totals: Object.fromEntries(byMember),
    years: pivots.years,
  };
}
