import { timestamp } from "../../.agents/skills/dgkma-bank-ledger/scripts/ibk-transactions.mjs";

const directions = new Set(["수입", "지출"]);

function requireLedger(condition, reason) {
  if (!condition) throw new Error(reason);
}

// Source columns B, C, D, G. Include split details, which carry their own direction.
export function auditLedgerCategories(entries, pivot, firstRow = 4) {
  const rows = [];
  const groups = new Map();
  let totalCount = 0;
  let totalAmount = 0;
  for (const [index, [date, kind, amount, value]] of entries.entries()) {
    if (!directions.has(kind)) {
      requireLedger(
        amount == null || amount === "" || ["이월", "분개", "통장이전"].includes(kind),
        "ledger_direction_unrecognized",
      );
      continue;
    }
    const category = String(value ?? "").trim();
    if (category === "승인 후 전액취소") continue;
    requireLedger(Number.isSafeInteger(amount), "ledger_amount_invalid");
    const key = JSON.stringify([kind, category]);
    const group = groups.get(key) ?? { count: 0, amount: 0 };
    group.count++;
    group.amount += amount;
    groups.set(key, group);
    totalCount++;
    totalAmount += amount;
    if (!category) {
      const at = timestamp(date);
      requireLedger(at, "ledger_unclassified_date_invalid");
      rows.push({ row: firstRow + index, kind, amount, at });
    }
  }
  const header = ["구분", "거래구분", "건수", "거래금액 합계"];
  requireLedger(
    header.every((v, i) => pivot[0]?.[i] === v),
    "ledger_pivot_header_invalid",
  );
  let direction;
  let subtotal;
  for (const [label, category, count, amount] of pivot.slice(1)) {
    if (label === "총계") {
      requireLedger(
        !direction && !groups.size && count === totalCount && amount === totalAmount,
        "ledger_pivot_category_mismatch",
      );
      return { rows, totalCount, totalAmount };
    }
    if (directions.has(label)) {
      requireLedger(!direction, "ledger_pivot_subtotal_missing");
      direction = label;
      subtotal = { count: 0, amount: 0 };
    } else if (direction && label === direction + " 총계") {
      requireLedger(
        count === subtotal.count && amount === subtotal.amount,
        "ledger_pivot_subtotal_mismatch",
      );
      direction = undefined;
      continue;
    } else {
      requireLedger(direction && !label, "ledger_pivot_direction_invalid");
    }
    const key = JSON.stringify([direction, String(category ?? "").trim()]);
    const source = groups.get(key);
    requireLedger(
      source && source.count === count && source.amount === amount,
      "ledger_pivot_category_mismatch",
    );
    groups.delete(key);
    subtotal.count += count;
    subtotal.amount += amount;
  }
  throw new Error("ledger_pivot_grand_total_missing");
}

// Only the first linked row is the case. A second link can point to an original charge.
export function reconcileOpenCategories(year, sheetId, audit, checklist) {
  const missing = audit.rows.filter((entry) => {
    const item = checklist.cases.get(year + "!" + entry.row);
    return (
      !item || item.sheetId !== sheetId || item.at !== entry.at || item.amount !== entry.amount
    );
  });
  return {
    open: checklist.open,
    questions: checklist.rows,
    unclassified: audit.rows.length,
    untrackedRows: missing,
    totalCount: audit.totalCount,
    totalAmount: audit.totalAmount,
  };
}
