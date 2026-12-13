import { readAnnualMembership } from "../../server/modules/dues/annual-membership.ts";
import { koreaCalendarDay } from "../../shared/domain/korea-date.ts";

const read = (client, ids, day, excluded = []) =>
  readAnnualMembership(client, ids, day, day, excluded, "onboarding");

// Only called after member/year totals have matched in the same read-only DB transaction.
async function assessedBatch(client, scope, bank, receipts) {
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
  const members = await transitions(client, on, groups, held);
  return { members, held, excluded };
}

// Reconstruct the before state by removing only this bank window's allocations.
// A retried production verification has no pending INSERTs to identify the window.
async function transitions(client, on, groups, held) {
  const ids = [...groups.keys()];
  if (!ids.length) return [];
  const { rows: roster } = await client.query(
    `SELECT u.id, u.alumni_name AS name, u.generation, u.department,
            d.admission_date AS "admissionDate"
       FROM public.users u JOIN public.dues_assessment_members d ON d.id=u.id
      WHERE u.id=ANY($1::uuid[])`,
    [ids],
  );
  const allocationKeys = [...groups.values()].flat().map((a) => a.allocation);
  const before = await read(client, ids, on, allocationKeys);
  const after = await read(client, ids, on);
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
    members.push({
      ...person,
      year: Number(on.slice(0, 4)),
      assessmentOn: on,
      before: reduced(b),
      after: reduced(a),
      fees,
    });
  }
  return members;
}

// Ignore locally cached tiers. A pending or approved plan must still have the
// same allocated deposit, a qualifying transition and a current right to join.
export async function recheckCandidates(client, members, target, today = koreaCalendarDay()) {
  const byDay = new Map();
  for (const { id, year, assessmentOn, fees } of members) {
    if (
      !id ||
      !/^\d{4}-\d\d-\d\d$/.test(assessmentOn) ||
      assessmentOn > today ||
      Number(assessmentOn.slice(0, 4)) !== year ||
      !fees?.length ||
      new Set(fees.map((f) => f.allocation)).size !== fees.length ||
      !fees.every((f) => {
        const r = target.byId.get(f.receipt),
          a = r?.payments.get(f.allocation);
        return (
          a?.userId === id &&
          a.year === year &&
          a.amount === f.amount &&
          a.status === "ledger_staged" &&
          a.type === "연회비" &&
          r.receivedOn <= assessmentOn
        );
      })
    )
      continue;
    const group = byDay.get(assessmentOn) ?? new Map();
    group.set(id, fees);
    byDay.set(assessmentOn, group);
  }
  const reviewed = [];
  for (const [day, group] of byDay) reviewed.push(...(await transitions(client, day, group, [])));
  const active = reviewed.filter(
    (m) =>
      m.before.tier === "일반회원" &&
      m.after.tier === "권리회원" &&
      ["annual-paid", "monthly-paid"].includes(m.after.reason),
  );
  if (!active.length) return [];
  const status = new Map(
    (
      await read(
        client,
        active.map((m) => m.id),
        today,
      )
    ).map((r) => [r.id, r.status]),
  );
  const prior = new Set();
  for (const r of target.byId.values()) {
    for (const p of r.payments.values()) {
      if (p.userId && p.amount > 0) prior.add(p.userId + "/" + p.year);
    }
  }
  return active.map(({ id, year, name, generation, admissionDate, assessmentOn, fees }) => ({
    id,
    name,
    generation,
    admissionDate,
    assessmentOn,
    on: today,
    tier: status.get(id)?.tier,
    reason: status.get(id)?.reason,
    priorYearPayer: prior.has(id + "/" + (year - 1)),
    allocations: fees.map((f) => f.allocation),
  }));
}

export async function assessProductionWindow(
  client,
  { onboarding, backlog, pendingWindows, bank },
  target,
) {
  const today = koreaCalendarDay();
  const receipts = [...target.byId.values()].map((r) => ({
    ...r,
    receiptKey: r.id,
    allocations: [...r.payments.values()],
  }));
  if (pendingWindows) {
    const pendingResults = [];
    for (const window of pendingWindows)
      pendingResults.push(await assessedBatch(client, window, bank, receipts));
    const currentRights = await recheckCandidates(
      client,
      pendingResults.flatMap((r) => r.members),
      target,
      today,
    );
    return { pendingResults, currentRights };
  }
  const batch = await assessedBatch(client, onboarding, bank, receipts);
  // A routine top-up must not replace an older unprocessed transition for
  // the same UUID. Validate each transition against its own allocation set.
  const currentRights = await recheckCandidates(client, batch.members, target, today);
  const remaining = backlog.filter((m) => !currentRights.some((r) => r.id === m.id));
  if (remaining.length)
    currentRights.push(...(await recheckCandidates(client, remaining, target, today)));
  return {
    ...batch,
    currentRights,
    checkedOn: today,
    priorYearPayers: currentRights
      .filter((r) => r.priorYearPayer)
      .map((r) => r.id)
      .sort(),
  };
}
