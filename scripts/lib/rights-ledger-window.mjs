// Pure code shared with the connected quick-inquiry runner. The window excludes
// the verified opening transaction, even when several entries share a timestamp.
export function verifiedDuesWindow(inquiry, checked, comparison, annual, timestamp) {
  if (
    !inquiry.complete ||
    !inquiry.throughCheckpoint ||
    !checked.complete ||
    !comparison.matched ||
    !checked.matchesFooter ||
    checked.totals?.difference !== 0 ||
    checked.totals?.balanceChange !== checked.totals.checksum ||
    inquiry.transactions.length !== comparison.count
  ) {
    throw new Error("두 장부·은행·잔액 검산 미완료 (대조 건수 " + comparison.count + ").");
  }
  const bankRows = new Map(comparison.bank.matches.map((m) => [m.transaction, m.row]));
  const rows = new Map(comparison.annual.matches.map((m) => [m.transaction, m.row]));
  const first = inquiry.transactions[0],
    anchor = inquiry.checkpoint;
  if (
    !first ||
    first.at !== anchor.at ||
    first.credit - first.debit !== anchor.amount ||
    first.balance !== anchor.balance
  )
    throw new Error("조회 첫 거래와 검산 시작 거래 불일치");
  const entries = [],
    unclassified = [];
  for (const [i, tx] of inquiry.transactions.entries()) {
    if (i === 0 || !tx.credit) continue;
    const row = rows.get(i + 1),
      bankRow = bankRows.get(i + 1);
    if (!row || !bankRow) throw new Error("은행 순번 " + (i + 1) + "의 두 장부 행 누락");
    const index = row - annual.firstRow,
      parent = annual.values[index];
    const split = parent[1] === "분개" || parent[5] === "분개";
    let details = [row];
    if (split) {
      details = [];
      for (let j = index + 1; j < annual.values.length; j++) {
        const r = annual.values[j];
        if ((r[3] !== "" && r[3] != null) || timestamp(r[0]) !== tx.at) break;
        details.push(annual.firstRow + j);
      }
      const sum = details.reduce((total, n) => total + annual.values[n - annual.firstRow][2], 0);
      if (sum !== tx.credit) {
        unclassified.push({ row, reason: "분개 합계 대조 필요", amount: tx.credit });
        continue;
      }
    }
    const feeRows = details.filter((n) => annual.values[n - annual.firstRow][5] === "회비수입");
    for (const n of details.filter((n) => !annual.values[n - annual.firstRow][5])) {
      unclassified.push({
        row: n,
        reason: "거래구분 미확인",
        amount: annual.values[n - annual.firstRow][2],
      });
    }
    if (feeRows.length)
      entries.push({ row, bankRow, at: tx.at, amount: tx.credit, balance: tx.balance, feeRows });
  }
  return {
    source: "dgkma-ibk-quick-ledger/v1",
    queriedAt: inquiry.queriedAt,
    from: anchor,
    to: inquiry.last,
    checksum: checked.totals.checksum,
    pivot: checked.totals.pivot,
    newCount: inquiry.transactions.length - 1,
    entries,
    unclassified,
  };
}
