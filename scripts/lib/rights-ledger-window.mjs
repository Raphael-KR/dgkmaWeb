import { accountingCore } from "./accounting-core.mjs";

export function windowInput(inquiry, checked, comparison, annual, timestamp) {
  return {
    complete:!!inquiry.complete, throughCheckpoint:!!inquiry.throughCheckpoint, checked:!!checked.complete,
    matched:!!comparison.matched, footer:!!checked.matchesFooter,
    difference:checked.totals?.difference, balanceChange:checked.totals?.balanceChange, checksum:checked.totals?.checksum,
    count:comparison.count, firstRow:annual.firstRow, anchor:inquiry.checkpoint,
    transactions:inquiry.transactions.map(({at,credit,debit,balance}) => ({at,credit,debit,balance})),
    bank:comparison.bank.matches, annual:comparison.annual.matches,
    rows:annual.values.map(([date,kind,amount,balance,,category]) => ({
      at:timestamp(date), split:kind === "분개" || category === "분개", hasBalance:balance != null && balance !== "",
      category:String(category ?? ""), amount:Number.isSafeInteger(amount) ? amount : null,
    })),
  };
}

// Preserve the field order used by existing approval and receipt hashes.
export function allocationScope(inquiry, checked, result) {
  return {
    source:"dgkma-ibk-quick-ledger/v1", queriedAt:inquiry.queriedAt, from:inquiry.checkpoint, to:inquiry.last,
    checksum:checked.totals.checksum, pivot:checked.totals.pivot, newCount:inquiry.transactions.length - 1,
    entries:result.entries.map(({row,bankRow,at,amount,balance,feeRows}) => ({row,bankRow,at,amount,balance,feeRows})),
    unclassified:result.unclassified.map(({row,reason,amount}) => ({row,reason,amount})),
  };
}

export function verifiedDuesWindow(inquiry,checked,comparison,annual,timestamp) {
  const input = windowInput(inquiry,checked,comparison,annual,timestamp);
  return allocationScope(inquiry,checked,accountingCore("window",input));
}
