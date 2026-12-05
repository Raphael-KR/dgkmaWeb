import { readAnnualMembership } from "../../server/modules/dues/annual-membership.ts";

export async function currentRights(client, ids, on) {
  if (!ids?.length) return [];
  const rows = await readAnnualMembership(client, ids, on, on);
  return rows.map((r) => ({ id: r.id, on, tier: r.status.tier, reason: r.status.reason }));
}

// Only called after member/year totals have matched in the same read-only DB transaction.
export async function assessedBatch(client, scope, bank, receipts) {
  const on = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(
    new Date(scope.queriedAt),
  );
  const yr = Number(on.slice(0, 4)),
    groups = new Map(),
    held = [...scope.unclassified],
    excluded = [];
  const byRow = new Map(bank.map((e) => [JSON.stringify([e.statementKey, e.row]), e]));
  const byTime = new Map();
  for (const r of receipts) {
    const first = r.sourceRows[0],
      key = JSON.stringify([first.account, first.occurredAt]);
    const list = byTime.get(key) ?? [];
    list.push(r);
    byTime.set(key, list);
  }
  for (const e of scope.entries) {
    const key = JSON.stringify(["기업", e.at.replace(" ", "T") + "+09:00"]);
    const entry = byRow.get(JSON.stringify([key, e.row]));
    if (
      !entry ||
      entry.statementKey !== key ||
      entry.balance !== e.balance ||
      entry.gross !== e.amount ||
      JSON.stringify(entry.feeRows.map((v) => v.row)) !== JSON.stringify(e.feeRows)
    ) {
      held.push({ row: e.row, reason: "검산 당시 원입금·분개 행과 현재 장부 불일치" });
      continue;
    }
    const hits = (byTime.get(entry.key) ?? []).filter((r) => r.bankAmount === e.amount);
    if (hits.length !== 1) {
      held.push({ row: e.row, reason: "원입금 식별자 대조", matches: hits.length });
      continue;
    }
    const [receipt] = hits,
      unused = new Map(receipt.allocations.map((a) => [a.allocationKey, a]));
    for (const [i, detail] of entry.feeRows.entries()) {
      const [label, year, amount] = entry.parts[i];
      if (year !== yr) {
        excluded.push({ row: detail.row, year, reason: "다른 귀속연도" });
        continue;
      }
      if (!detail.memberId) {
        held.push({ row: detail.row, reason: "연도 장부 N열 UUID 없음" });
        continue;
      }
      const source = receipt.sourceRows.find((s) => {
        const a = unused.get(s.allocationKey);
        return (
          s.label === label &&
          a?.userId === detail.memberId &&
          a.year === year &&
          a.amount === amount
        );
      });
      if (!source) {
        held.push({ row: detail.row, reason: "UUID별 DB 배분 대조 필요" });
        continue;
      }
      unused.delete(source.allocationKey);
      const fees = groups.get(detail.memberId) ?? [];
      fees.push({
        row: detail.row,
        parentRow: e.row,
        bankRow: e.bankRow,
        amount,
        facultyPaid: entry.facultyPaid,
        receipt: receipt.receiptKey,
        allocation: source.allocationKey,
      });
      groups.set(detail.memberId, fees);
    }
  }
  const ids = [...groups.keys()];
  if (!ids.length) return { members: [], held, excluded };
  const { rows: roster } = await client.query(
    'SELECT id, alumni_name AS name, generation, department, admission_date AS "admissionDate" FROM public.users WHERE id=ANY($1::uuid[])',
    [ids],
  );
  const allocationKeys = [...groups.values()].flat().map((a) => a.allocation);
  const before = await readAnnualMembership(client, ids, on, on, allocationKeys);
  const after = await readAnnualMembership(client, ids, on, on);
  const members = [];
  for (const id of ids) {
    const person = roster.find((r) => r.id === id),
      b = before.find((r) => r.id === id),
      a = after.find((r) => r.id === id);
    const fees = groups.get(id),
      expected = fees.reduce((n, f) => n + f.amount, 0);
    const delta =
      a && b && a.status.paidAmount !== null && b.status.paidAmount !== null
        ? a.status.paidAmount - b.status.paidAmount
        : null;
    if (
      !person ||
      !a ||
      !b ||
      delta !== expected ||
      a.paymentCount - b.paymentCount !== fees.length
    ) {
      held.push({
        id,
        rows: fees.map((f) => f.row),
        reason: "회원별 반영 전후 배분 대조 필요",
        expected,
        actual: delta,
      });
      continue;
    }
    const reduced = (r) => ({
      tier: r.status.tier,
      reason: r.status.reason,
      amount: r.status.paidAmount,
      count: r.paymentCount,
    });
    members.push({ ...person, year: yr, before: reduced(b), after: reduced(a), fees });
  }
  return { members, held, excluded };
}
