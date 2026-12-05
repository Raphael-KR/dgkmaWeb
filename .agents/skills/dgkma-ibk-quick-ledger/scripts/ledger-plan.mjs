import { compareBooks, keyOf, ledgerEntries } from '../../dgkma-bank-ledger/scripts/compare-ibk.mjs';
import { day, timestamp, won } from '../../dgkma-bank-ledger/scripts/ibk-transactions.mjs';

const bankId = 1769184386;
const annualId = 766788766;
const books = {
  bank: '1d9C3cMd_0MomQtF5cfAk-9doVKRxsy8OKiO1MqvYqA0',
  annual: '1aStEZeCSHIUqS4W81umlW8B3pMCJpx-u5Oe_IHcD49k',
};

function ledger(input, to) {
  day(to);
  if (!to.startsWith('2026-')) throw new Error('2026년 장부 설정입니다. 새 회계연도의 장부와 결산 범위를 지정하세요.');
  return Object.fromEntries(['bank', 'annual'].map(type => {
    const {found, issues} = ledgerEntries(input[type], type, '2026-01-01', to);
    if (issues.length || !found.length) throw new Error(type + ' 실거래 확인: ' + issues.join(', '));
    return [type, found];
  }));
}

export function checkpointFor(input, to) {
  const {bank, annual} = ledger(input, to);
  const saved = input.checkpoint;
  const {checksum, pivot} = input.settlement ?? {};
  if (!saved && (keyOf(bank.at(-1)) !== keyOf(annual.at(-1)) ||
      !Number.isSafeInteger(checksum) || checksum !== pivot ||
      checksum !== bank.at(-1).balance - won(input.openingBalance))) {
    throw new Error('두 장부의 마지막 거래 또는 결산이 다릅니다. 직전 검산 결과의 기준 거래를 전달하세요.');
  }
  const point = saved ?? bank.at(-1);
  for (const [type, rows] of Object.entries({bank, annual})) {
    const count = rows.filter(row => keyOf(row) === keyOf(point)).length;
    if (count !== 1) throw new Error(type + ' 기준 거래의 출현 횟수 ' + count + ' (기대 1)');
  }
  return {at: timestamp(point.at), amount: won(point.amount), balance: won(point.balance)};
}

const cell = value => value === '' || value == null ? {} : {
  userEnteredValue: typeof value === 'number' ? {numberValue:value} : {stringValue:value},
};
const update = (sheetId, row, col, rows) => ({updateCells: {
  start: {sheetId, rowIndex:row - 1, columnIndex:col - 1},
  rows: rows.map(values => ({values:values.map(cell)})), fields: 'userEnteredValue',
}});
const serial = at => Date.parse(at.replace(' ', 'T') + 'Z') / 86400000 + 25569;
const label = s => String(s ?? '').normalize('NFKC').replace(/\s+/g, '');
const cellsAt = (block, row) => block.values[row - block.firstRow];

function bankFooter(input, last) {
  const footer = cellsAt(input.bank, last.row + 1);
  if (label(footer?.[1]) !== '합계') throw new Error('은행 원장의 마지막 거래 바로 뒤 합계 행을 확인하세요.');
  return footer;
}

function bookingFor(r, input) {
  const given = input.classifications?.find(x => keyOf(x) === keyOf({...r, amount:r.credit - r.debit}));
  if (given) return given;
  const memo = label(r.description);
  if (!r.credit || !/^\d+기.+회비$/.test(memo)) return null;
  // Match an explicit cohort and name against an identity already verified in the ledger.
  const candidates = new Map();
  for (const row of input.annual.values) {
    if (row[5] !== '회비수입' || !row[12]) continue;
    const m = String(row[4]).match(/^(\d+기\s+\S+)\s+/);
    if (m && label(m[1]) + '회비' === memo) candidates.set(row[12], row[4]);
  }
  if (candidates.size !== 1) return null;
  const [[uuid, content]] = candidates;
  return {content, category:'회비수입', memo:'2026년도 회비', uuid};
}

export function planLedger(input) {
  const {inquiry, checkpoint} = input;
  if (!inquiry?.throughCheckpoint || !inquiry.complete || !checkpoint ||
      keyOf(checkpointFor(input, inquiry.to)) !== keyOf(checkpoint) || inquiry.from !== timestamp(checkpoint.at).slice(0, 10)) {
    throw new Error('기준 거래부터 은행 조회 종료까지의 검산 자료가 필요합니다.');
  }
  const compared = compareBooks({...input, settlement:undefined});
  if (compared.issues.length || [compared.bank, compared.annual].some(b => b.extraRows.length || b.conflicts.length)) {
    throw new Error(JSON.stringify(compared));
  }
  const {bank} = ledger(input, inquiry.to);
  const newRows = type => {
    const {matches, missing} = compared[type];
    if (missing.some((n, i) => n !== matches.length + i + 1)) throw new Error(type + ' 과거 누락행의 삽입 위치를 확인하세요.');
    return missing.map(n => inquiry.transactions[n - 1]);
  };
  const bankRows = newRows('bank'), annualRows = newRows('annual');
  const bankLast = bank.at(-1);
  const previousSequence = won(cellsAt(input.bank, bankLast.row)[0]);
  const lastAnnualOffset = input.annual.values.findLastIndex(r => timestamp(r[0]) && r[1] !== '이월');
  const firstAnnual = input.annual.firstRow + lastAnnualOffset + 1;
  const next = input.annual.values.slice(lastAnnualOffset + 1, lastAnnualOffset + 1 + annualRows.length);
  if (annualRows.length && (firstAnnual + annualRows.length - 1 > input.annualGridRows ||
      !next.every(r => [...r.slice(0, 8), r[12], r[13]].every(c => c == null || c === '')) ||
      annualRows[0].at < timestamp(input.annual.values[lastAnnualOffset][0]))) {
    throw new Error('연도 장부의 시간순 기입 위치, 빈 입력 범위 또는 이월행을 확인하세요.');
  }
  const out = {bank:{spreadsheet_id:books.bank, requests:[]}, annual:{spreadsheet_id:books.annual, requests:[]}};
  const footer = bankFooter(input, bankLast);
  if (bankRows.length) {
    const b = out.bank.requests;
    b.push({insertDimension:{range:{sheetId:bankId, dimension:'ROWS', startIndex:bankLast.row, endIndex:bankLast.row + bankRows.length}, inheritFromBefore:true}});
    b.push(update(bankId, bankLast.row + 1, 1, bankRows.map((r, i) => [
      previousSequence + i + 1, r.at, r.debit, r.credit, r.balance, r.description, r.counterAccount,
      r.counterBank, r.bankMemo, r.bankType, r.cheque ? won(r.cheque) : null, r.cms, r.accountHolder,
    ])));
    if (!Array.isArray(input.bankFooterFormulas)) throw new Error('은행 원장 합계 행의 수식 응답이 필요합니다.');
    for (const [column, field] of [[2, 'debit'], [3, 'credit']]) {
      if (!String(input.bankFooterFormulas[column]).startsWith('=')) {
        b.push(update(bankId, bankLast.row + bankRows.length + 1, column + 1,
          [[won(footer[column]) + bankRows.reduce((sum, r) => sum + r[field], 0)]]));
      }
    }
  }
  const to = inquiry.to;
  const endDate = to.slice(5).split('-').map(Number).join('/');
  if (!/^기업은행\(\d+\/\d+~\d+\/\d+\)$/.test(input.bankTitle) || !input.bankHeader) {
    throw new Error('기업은행 원장의 탭 이름과 조회 헤더를 확인하세요.');
  }
  const title = input.bankTitle.replace(/~\d+\/\d+\)$/, '~' + endDate + ')');
  if (title !== input.bankTitle) out.bank.requests.push({updateSheetProperties:{properties:{sheetId:bankId,title},fields:'title'}});
  if (bankRows.length || !input.bankHeader.includes('조회종료일자:' + to)) {
    const observed = new Date(Date.parse(inquiry.queriedAt) + 32400000).toISOString();
    const [y, m, d] = observed.slice(0, 10).split('-');
    const cash = n => n.toLocaleString('en-US') + '원';
    const available = inquiry.availableBalance;
    const header = input.bankHeader.replace(/조회기준일:[^\n]*/, `조회기준일:${y}년 ${m}월 ${d}일 ${observed.slice(11, 16)}`)
      .replace(/현재잔액:[\d,]+원/, '현재잔액:' + cash(inquiry.last.balance))
      .replace(/출금가능금액:[^\n]*/, '출금가능금액:' + (available == null ? '빠른조회 미표시' : cash(available)))
      .replace(/조회종료일자:\d{4}-\d{2}-\d{2}/, '조회종료일자:' + to);
    out.bank.requests.push(update(bankId, 2, 1, [[header]]));
  }
  const bookings = annualRows.map(r => bookingFor(r, input));
  const unclassified = annualRows.flatMap((r, i) => {
    const b = bookings[i];
    if (b?.category && (b.category !== '회비수입' || b.uuid)) return [];
    return [{row:firstAnnual + i, at:r.at, amount:r.credit - r.debit, description:r.description}];
  });
  if (annualRows.length) {
    out.annual.requests.push(update(annualId, firstAnnual, 2, annualRows.map((r, i) => [
      serial(r.at), r.credit ? '수입' : '지출', r.credit - r.debit, r.balance,
      bookings[i]?.content ?? r.description, bookings[i]?.category, bookings[i]?.memo, '기업',
    ])));
    out.annual.requests.push(update(annualId, firstAnnual, 14, bookings.map(x => [x?.uuid])));
  }
  const heading = to.split('-').map(Number).join('. ') + '. 조회 기준';
  if (input.annualHeading !== heading) out.annual.requests.push(update(annualId, 1, 8, [[heading]]));
  return {
    ...out,
    added:{bank:bankRows.length, annual:annualRows.length},
    unclassified,
    duesChanged:bookings.some(x => x?.category === '회비수입'),
  };
}

export function verifyLedger(input) {
  const compared = compareBooks(input);
  const {bank, annual} = ledger(input, input.inquiry.to);
  const last = input.inquiry.last;
  const footer = bankFooter(input, bank.at(-1));
  const totals = bank.reduce(([debit, credit], {row}) => {
    const cells = cellsAt(input.bank, row);
    return [debit + won(cells[2], {blankIsZero:true}), credit + won(cells[3], {blankIsZero:true})];
  }, [0, 0]);
  const matchesFooter = input.bank.firstRow === 4 && totals.every((total, i) => total === won(footer[i + 2]));
  const complete = compared.matched && compared.totals?.difference === 0 && matchesFooter &&
    keyOf(last) === keyOf(bank.at(-1)) && keyOf(last) === keyOf(annual.at(-1));
  for (const type of ['bank', 'annual']) {
    const part = compared[type];
    part.matchedCount = part.matches.length;
    part.lastMatchedRow = part.matches.at(-1)?.row;
    delete part.matches;
  }
  return {...compared, complete, matchesFooter, last, checkpoint:complete ? last : input.checkpoint};
}
