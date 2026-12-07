import { accountingCore } from '../../../../scripts/lib/accounting-core.mjs';

// Batch each source column across the native boundary. Keep errors attached to
// individual cells until a transaction actually consumes that cell.
const normalization = new Map();
export function warmColumn(kind, values) {
  let cache = normalization.get(kind);
  if (!cache || cache.size > 32000) normalization.set(kind, cache = new Map());
  const missing = [...new Set(values.map(v => v ?? ''))].filter(v => !cache.has(v));
  if (!missing.length) return;
  const results = accountingCore('normalize', missing.map(v => ({
    kind, text:String(v), numeric:typeof v === 'number',
  })));
  missing.forEach((v,i) => {
    const result = results[i];
    cache.set(v,result);
    if (kind === 'timestamp' && result.text) cache.set(result.text,result);
  });
}
function cellValue(kind,value) {
  const key = value ?? '';
  if (!normalization.get(kind)?.has(key)) warmColumn(kind,[key]);
  const cell = normalization.get(kind).get(key);
  if (cell.error) throw new Error(cell.error);
  return cell.number ?? cell.text ?? null;
}
export const day = value => cellValue('day',value);
export const timestamp = value => cellValue('timestamp',value);
export const serial = value => cellValue('serial',value);
export const won = (value, {blankIsZero=false}={}) => cellValue(blankIsZero ? 'blankWon' : 'won',value);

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
  warmColumn('timestamp',gridRows.map(row => row[timeCol]));
  warmColumn('blankWon',gridRows.flatMap(row => [row[debitCol],row[creditCol]]));
  warmColumn('won',gridRows.map(row => row[balanceCol]));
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
  const checkedDay = new Date(Date.parse(evidence.observedAt) + 9 * 3600000).toISOString().slice(0, 10);
  const {reverse, issues, last, ...counts} = accountingCore('bank', {
    range, checkedDay, rows: rows.map(({at, debit, credit, balance}) => ({at, debit, credit, balance})), evidence,
  });
  return {
    account:'기업', from:range.from, to:range.to, observedAt:evidence.observedAt,
    complete:issues.length === 0, issues, count:rows.length, ...counts,
    currentBalance:evidence.currentBalance ?? null, availableBalance:evidence.availableBalance ?? null,
    last:last ? {at:last.at,amount:last.amount,balance:last.balance} : null, transactions:reverse ? [...rows].reverse() : rows,
  };
}
