import { day, timestamp, won } from './ibk-transactions.mjs';

function sheetBlock(input, startColumn) {
  const parsed = input?.structuredContent ?? input;
  if (Number.isSafeInteger(parsed?.firstRow) && parsed.firstRow > 0 && Array.isArray(parsed.values)) return parsed;
  const address = String(parsed?.range ?? '').split('!').at(-1);
  const a1 = address.match(/^\$?([A-Z]+)\$?([1-9]\d*)(?::\$?[A-Z]+\$?[1-9]\d*)?$/);
  if (!a1 || (startColumn && a1[1] !== startColumn) || (parsed.majorDimension && parsed.majorDimension !== 'ROWS')) {
    throw new Error('Google Sheets 응답의 실제 A1 범위와 시작 열을 확인하세요.');
  }
  if (parsed.values != null && !Array.isArray(parsed.values)) throw new Error('시트 행 배열을 확인하세요.');
  return { firstRow: Number(a1[2]), values: parsed.values ?? [] };
}

export function readWindows({from, to, bankDates, annualDates}) {
  day(from); day(to);
  if (from > to) throw new Error('조회 시작일이 종료일보다 늦습니다.');
  const windowFor = (data, left, right) => {
    const {firstRow, values} = sheetBlock(data,'B');
    let first = null, last = null;
    for (const [i, row] of values.entries()) {
      const at = timestamp(row[0]);
      if (!at) {
        if (/^\s*\d{4}\s*[-./]/.test(String(row[0]))) throw new Error((firstRow + i) + '행의 시트 거래일시를 확인하세요.');
        continue;
      }
      if (at.slice(0,10) < from || at.slice(0,10) > to) continue;
      first ??= firstRow + i;
      last = firstRow + i;
    }
    return first == null ? null : left + Math.max(firstRow,first-1) + ':' + right + (last+1);
  };
  return {bank: windowFor(bankDates,'A','M'), annual:windowFor(annualDates,'B','I')};
}

function settlementValues(input) {
  if (!input.table) return input;
  const rows = sheetBlock(input.table).values;
  const clean = value => String(value ?? '').replace(/\s/g,'');
  const headers = rows.filter(row => row.some(cell => clean(cell) === '구분') && row.some(cell => /거래금액합계|SUMof거래금액/i.test(clean(cell))));
  const checksumRows = rows.filter(row => row.some(cell => clean(cell) === '체크썸'));
  if (headers.length !== 1 || checksumRows.length !== 1) throw new Error('결산표의 구분·거래금액 합계·체크썸을 식별할 수 없습니다.');
  const kindCol = headers[0].findIndex(v=>clean(v)==='구분');
  const amountCol = headers[0].findIndex(v=>/거래금액합계|SUMof거래금액/i.test(clean(v)));
  const totals = rows.filter(row => clean(row[kindCol]) === '총계');
  if (totals.length !== 1) throw new Error('결산 피벗의 총계 행을 확인하세요.');
  const checksumCol = checksumRows[0].findIndex(v=>clean(v)==='체크썸');
  return { ...input, checksum:checksumRows[0][checksumCol+1], pivot:totals[0][amountCol] };
}

function entries(block, type, from, to) {
  if (!Number.isSafeInteger(block?.firstRow) || block.firstRow < 1 || !Array.isArray(block.values)) {
    throw new Error(type + '에는 실제 범위의 firstRow와 values가 필요합니다.');
  }
  const found = [], issues = [];
  let splitTime = null;
  for (const [i, cells] of block.values.entries()) {
    const row = block.firstRow + i;
    const rawDate = cells[type === 'bank' ? 1 : 0];
    const at = timestamp(rawDate);
    if (!at) {
      if (/^\s*\d{4}[-./]/.test(String(rawDate))) issues.push(row + '행 거래시각 형식 확인');
      continue;
    }
    if (at.slice(0,10) < from || at.slice(0,10) > to) continue;
    try {
      if (type === 'bank') { // IBK A:M, including the sequence in A
        const debit = won(cells[2], { blankIsZero: true }), credit = won(cells[3], { blankIsZero: true });
        // IBK emits a zero-value account-opening marker as a dated row; it is not a cash movement.
        if (debit === 0 && credit === 0 && won(cells[4]) === 0 &&
            !String(cells[5] ?? '').trim() && !String(cells[8] ?? '').trim() && String(cells[9] ?? '').trim() === '신규') continue;
        if (debit < 0 || credit < 0 || (debit > 0) === (credit > 0)) throw new Error('입출금');
        found.push({ row, at, amount: credit - debit, balance: won(cells[4]), description:cells[5], bankMemo:cells[8] });
      } else { // Annual B:I; E is empty for split details
        const [ , kind, amount, balance, content, category, , account ] = cells;
        if ([kind, content, category].some(v => /^(전기|차기)이월(금)?$/.test(String(v).replace(/\s/g,'')))) continue;
        if (account && !['기업','기업은행'].includes(String(account).trim())) continue;
        if (balance == null || String(balance).trim() === '') {
          if (splitTime !== at && account) issues.push(row + '행 잔액 누락 또는 분개 상세 확인');
          continue;
        }
      if (/이월/.test(String(kind))) continue;
      if (!account) { issues.push(row + '행 계좌 미표기'); continue; }
        splitTime = String(kind).trim() === '분개' ? at : null;
        if (!['수입','지출','분개','통장이전'].includes(String(kind).trim())) throw new Error('거래 구분');
        found.push({ row, at, amount: won(amount), balance: won(balance) });
      }
    } catch {
      issues.push(row + '행 구분·금액·잔액 확인');
    }
  }
  return { found, issues };
}

export const keyOf = r => JSON.stringify([timestamp(r.at), r.amount, r.balance]);

export function ledgerEntries(input, type, from, to) {
  return entries(sheetBlock(input, type === 'bank' ? 'A' : 'B'), type, from, to);
}

function differences(expected, actual) {
  const groups = new Map();
  for (const row of actual) {
    const key = keyOf(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const missing = [], matches = [], conflicts = [];
  const norm = value => String(value ?? '').normalize('NFKC').trim();
  for (const item of expected) {
    const group = groups.get(keyOf(item));
    if (!group?.length) { missing.push(item.number); continue; }
    const differing = row => ['description','bankMemo'].filter(field => norm(row[field]) && norm(item[field]) && norm(row[field]) !== norm(item[field]));
    const best = group.findIndex(row => differing(row).length === 0);
    const [actualRow] = group.splice(Math.max(0,best), 1);
    matches.push({transaction:item.number, row:actualRow.row});
    const fields = differing(actualRow);
    if (fields.length) conflicts.push({row:actualRow.row, fields});
  }
  return { matches, missing, extraRows: [...groups.values()].flat().map(r => r.row), conflicts };
}

export function compareBooks({ inquiry, bank, annual, checkpoint, settlement }) {
  if (inquiry?.account !== '기업' || !Array.isArray(inquiry.transactions)) throw new Error('기업은행 기장용 결과 전체가 필요합니다.');
  const { from, to } = inquiry;
  const expected = inquiry.transactions.map((r, i) => ({ number: i + 1, at: r.at, amount: r.credit - r.debit, balance: r.balance, description:r.description, bankMemo:r.bankMemo }));
  const issues = [...(inquiry.issues ?? [])];
  if (!inquiry.complete) issues.push('은행 조회 전체 범위를 확인해야 합니다.');
  if (expected.length !== inquiry.count) issues.push('은행 거래 건수 불일치');
  if (checkpoint && !expected.some(r => keyOf(r) === keyOf(checkpoint))) issues.push('검산 기준 거래가 은행 조회에 없습니다.');
  const compare = (block, type) => {
    const real = ledgerEntries(block, type, from, to);
    issues.push(...real.issues.map(s => type + ' ' + s));
    let relevant = real.found;
    if (inquiry.throughCheckpoint) {
      const anchors = relevant.filter(r => keyOf(r) === keyOf(checkpoint));
      if (anchors.length !== 1) issues.push(type + ' 검산 기준 거래의 시트 출현 횟수 ' + anchors.length);
      else relevant = relevant.filter(r => r.row >= anchors[0].row);
    }
    return differences(expected, relevant);
  };
  const bankResult = compare(bank, 'bank'), annualResult = compare(annual, 'annual');
  let totals = null;
  if (settlement) {
    settlement = settlementValues(settlement);
    const checksum = won(settlement.checksum), pivot = won(settlement.pivot);
    totals = { checksum, pivot, difference: checksum - pivot };
    if (settlement.opening != null && settlement.closing != null) {
      totals.balanceChange = won(settlement.closing) - won(settlement.opening);
      if (totals.balanceChange !== checksum) issues.push('계좌 기초·기말잔액 차이와 체크썸 불일치');
    }
    if (totals.difference !== 0) issues.push('체크썸과 결산 피벗 불일치');
  }
  const matched = [bankResult,annualResult].every(r => r.missing.length === 0 && r.extraRows.length === 0 && r.conflicts.length === 0);
  return { from, to, count: expected.length, matched: matched && issues.length === 0, issues, bank: bankResult, annual: annualResult, totals };
}
