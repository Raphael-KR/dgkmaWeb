import { accountingCore } from "./accounting-core.mjs";
import { timestamp } from "../../.agents/skills/dgkma-bank-ledger/scripts/ibk-transactions.mjs";

export function categoryInput(entries, pivot, firstRow = 4) {
  if (!["구분", "거래구분", "건수", "거래금액 합계"].every((v,i) => pivot[0]?.[i] === v))
    throw new Error("ledger_pivot_header_invalid");
  const integer = value => Number.isSafeInteger(value) ? value : null;
  const rows = entries.map(([date,kind,amount,value],i) => {
    const category = String(value ?? "").trim();
    return {row:firstRow+i, kind:String(kind ?? ""), category, amount:integer(amount),
      blank:amount == null || amount === "",
      at:!category && ["수입","지출"].includes(kind) ? timestamp(date) : null};
  });
  return {rows, pivot:pivot.slice(1).map(([label,category,count,amount]) => ({
    label:String(label || ""), category:String(category ?? "").trim(), count:integer(count), amount:integer(amount),
  }))};
}

export function auditLedgerCategories(entries,pivot,firstRow) {
  return accountingCore("categories", categoryInput(entries,pivot,firstRow));
}

// Only the first linked row is the case. A second link can point to an original charge.
export function reconcileOpenCategories(year, sheetId, audit, checklist) {
  const cases = audit.rows.flatMap(entry => {
    const item = checklist.cases.get(year + "!" + entry.row);
    return item ? [{row:entry.row, at:item.at, amount:item.amount, sheetId:item.sheetId}] : [];
  });
  const missing = new Set(accountingCore("coverage", {sheetId,rows:audit.rows,cases}));
  return {
    open: checklist.open,
    questions: checklist.rows,
    unclassified: audit.rows.length,
    untrackedRows: audit.rows.filter(entry => missing.has(entry.row)),
    totalCount: audit.totalCount,
    totalAmount: audit.totalAmount,
  };
}
