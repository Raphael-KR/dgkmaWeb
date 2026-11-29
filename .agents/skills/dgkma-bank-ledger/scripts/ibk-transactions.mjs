// IBK displays dates in Seoul time. Sheets serial numbers represent the same wall clock.
export function day(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value) throw new Error('유효한 날짜를 YYYY-MM-DD로 지정하세요.');
  return value;
}

export function timestamp(value) {
  if (typeof value === 'number' && value >= 36526 && value < 73050) {
    return new Date(Date.UTC(1899, 11, 30) + Math.round(value * 86400) * 1000).toISOString().slice(0, 19).replace('T', ' ');
  }
  const parts = String(value ?? '').trim().match(/^(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})\.?[\sT]+(?:(오전|오후|AM|PM)\s*)?(\d{1,2}):(\d{2}):(\d{2})(?:\s*(AM|PM)|\+09:00)?$/i);
  if (!parts) return null;
  const [, year, month, date, korean, hour, minute, second, english] = parts;
  const ampm = (korean || english || '').toUpperCase();
  const h = Number(hour);
  if (h > 23 || Number(minute) >= 60 || Number(second) >= 60 || (ampm && (h < 1 || h > 12))) return null;
  const clockHour = ampm ? h % 12 + (['오후', 'PM'].includes(ampm) ? 12 : 0) : h;
  return day([year, month.padStart(2, '0'), date.padStart(2, '0')].join('-')) + ' ' +
    [String(clockHour).padStart(2, '0'), minute, second].join(':');
}

export function won(value, { blankIsZero = false } = {}) {
  const text = String(value ?? '').trim().replace(/원$/, '').trim();
  if (blankIsZero && (text === '' || text === '-')) return 0;
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) throw new Error('원화 금액 열의 형식을 확인하세요.');
  const amount = Number(text.replaceAll(',', ''));
  if (!Number.isSafeInteger(amount)) throw new Error('원 단위 정수 범위를 벗어났습니다.');
  return amount;
}

export function parseGrid(headers, gridRows) {
  const normalize = s => String(s).replace(/\s/g, '');
  const titles = headers.map(row => row.map(normalize)).find(row => row.includes('거래일시') || row.includes('거래일자'));
  if (!titles) throw new Error('은행 결과표에서 거래일시 헤더를 찾지 못했습니다.');
  const find = (...names) => titles.findIndex(title => names.includes(title));
  const timeCol = find('거래일시','거래일자'), debitCol = find('출금금액','출금액','출금'), creditCol = find('입금금액','입금액','입금'), balanceCol = find('잔액','거래후잔액');
  if ([debitCol, creditCol, balanceCol].includes(-1)) throw new Error('은행 결과표의 입금·출금·잔액 헤더를 확인하세요.');
  const extras = {
    description: find('거래내용','적요'), bankMemo: find('메모'), counterAccount: find('상대계좌번호'),
    counterBank: find('상대은행'), bankType: find('거래구분'), cms: find('CMS코드'),
    cheque: find('미결제(수표/어음)','수표어음금액'), accountHolder: find('상대계좌예금주명'),
  };
  // IBK's fixed row-number pane has a separate unlabeled header and data row for each transaction.
  const gutterWidths = new Set(headers.filter(h => h.every(label => !String(label).trim())).map(h => h.length));
  const transactions = [];
  for (const [index, row] of gridRows.entries()) {
    if (row.length !== titles.length && gutterWidths.has(row.length) &&
        row.every(v => /^\d*$/.test(String(v).trim()))) continue;
    const raw = String(row[timeCol] ?? '').trim();
    const at = timestamp(raw);
    if (!at) {
      if (/\d{4}\s*[-./]/.test(raw)) throw new Error('은행 결과 ' + (index + 1) + '행의 초 단위 거래일시를 확인하세요.');
      if (row.some(v => /합계|소계|총계|누계|거래.*없/.test(String(v).replace(/\s/g,''))) || row.every(v => ['', '-', '0'].includes(String(v).trim()))) continue;
      if (raw === '' && !String(row[debitCol] ?? '').trim() && !String(row[creditCol] ?? '').trim()) continue;
      throw new Error('은행 결과 ' + (index + 1) + '행을 실거래 또는 합계행으로 식별할 수 없습니다.');
    }
    const debit = won(row[debitCol], { blankIsZero: true });
    const credit = won(row[creditCol], { blankIsZero: true });
    if (debit < 0 || credit < 0 || (debit > 0) === (credit > 0)) throw new Error(at + '의 입출금 방향을 확인하세요.');
    const entry = { at, debit, credit, balance: won(row[balanceCol]) };
    for (const [name, col] of Object.entries(extras)) {
      if (col >= 0) entry[name] = row[col] ?? '';
    }
    transactions.push(entry);
  }
  return transactions;
}

export function report(range, rows, evidence) {
  const issues = [...evidence.issues];
  if (rows.some(r => r.at.slice(0, 10) < range.from || r.at.slice(0, 10) > range.to)) issues.push('조회기간 밖의 거래가 있습니다.');
  const continuous = ordered => ordered.every((row, n) => n === 0 ||
    (ordered[n - 1].at <= row.at && ordered[n - 1].balance + row.credit - row.debit === row.balance));
  let ordered = rows;
  if (!continuous(rows)) {
    ordered = [...rows].reverse();
    if (!continuous(ordered)) issues.push('거래 순서 또는 연속 잔액이 일치하지 않습니다.');
  }
  if (!rows.length && !evidence.explicitEmpty && evidence.totalCount !== 0) issues.push('은행의 0건 표시를 확인할 수 없습니다.');
  if (evidence.totalCount != null && evidence.totalCount !== rows.length) issues.push('은행 표시 건수와 수집 건수가 다릅니다.');
  const credits = rows.filter(r => r.credit > 0), debits = rows.filter(r => r.debit > 0);
  const creditTotal = credits.reduce((s,r) => s + r.credit, 0), debitTotal = debits.reduce((s,r) => s + r.debit, 0);
  if (evidence.bankTotals && (evidence.bankTotals.credit !== creditTotal || evidence.bankTotals.debit !== debitTotal)) issues.push('은행 표시 합계와 입출금 합계가 다릅니다.');
  const last = ordered.at(-1);
  const checkedDay = new Date(Date.parse(evidence.observedAt) + 9 * 3600000).toISOString().slice(0, 10);
  if (range.to === checkedDay && last && evidence.currentBalance != null && last.balance !== evidence.currentBalance) issues.push('마지막 거래 잔액과 현재잔액이 다릅니다.');
  return {
    account: '기업', from: range.from, to: range.to, observedAt: evidence.observedAt, complete: issues.length === 0, issues,
    count: rows.length, creditCount: credits.length, creditTotal, debitCount: debits.length, debitTotal,
    currentBalance: evidence.currentBalance ?? null, availableBalance: evidence.availableBalance ?? null,
    last: last ? { at: last.at, amount: last.credit - last.debit, balance: last.balance } : null, transactions: ordered,
  };
}
