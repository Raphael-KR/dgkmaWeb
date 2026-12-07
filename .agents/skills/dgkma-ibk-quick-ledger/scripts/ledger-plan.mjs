import { accountingCore } from '../../../../scripts/lib/accounting-core.mjs';
import { compareBooks, keyOf, ledgerEntries } from '../../dgkma-bank-ledger/scripts/compare-ibk.mjs';
import { day, timestamp, won, serial } from '../../dgkma-bank-ledger/scripts/ibk-transactions.mjs';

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

export function checkpointInput(input, to) {
  const {bank, annual} = ledger(input, to);
  const point = r => ({at:timestamp(r.at), amount:won(r.amount), balance:won(r.balance)});
  const saved = input.checkpoint ? point(input.checkpoint) : null;
  const {checksum, pivot} = input.settlement ?? {};
  return {bank:bank.map(point),annual:annual.map(point),saved,
    opening:saved ? null : won(input.openingBalance),
    checksum:Number.isSafeInteger(checksum) ? checksum : null, pivot:Number.isSafeInteger(pivot) ? pivot : null};
}

export function checkpointFor(input, to) {
  const {at,amount,balance} = accountingCore('checkpoint', checkpointInput(input,to));
  return {at,amount,balance};
}

const cell = value => value === '' || value == null ? {} : {
  userEnteredValue: typeof value === 'number' ? {numberValue:value} : {stringValue:value},
};
const update = (sheetId, row, col, rows) => ({updateCells: {
  start: {sheetId, rowIndex:row - 1, columnIndex:col - 1},
  rows: rows.map(values => ({values:values.map(cell)})), fields: 'userEnteredValue',
}});
const label = s => String(s ?? '').normalize('NFKC').replace(/\s+/g, '');
const cellsAt = (block, row) => block.values[row - block.firstRow];

function bankFooter(input, last) {
  const footer = cellsAt(input.bank, last.row + 1);
  if (label(footer?.[1]) !== '합계') throw new Error('은행 원장의 마지막 거래 바로 뒤 합계 행을 확인하세요.');
  return footer;
}

export function bookingInput(rows,input) {
  return {
    candidateRows:input.annual.values.flatMap((row,index) => {
      if (row[5] !== '회비수입' || !row[12]) return [];
      const m = String(row[4]).match(/^(\d+기\s+\S+)\s+/);
      return m ? [{index,id:row[12],label:label(m[1])+'회비'}] : [];
    }),
    explicitKeys:(input.classifications ?? []).map(keyOf),
    incoming:rows.map(r => {
      const memo = label(r.description);
      return {key:keyOf({...r,amount:r.credit-r.debit}),label:r.credit && /^\d+기.+회비$/.test(memo) ? memo : null};
    }),
  };
}

export function appendInput(compared) {
  return ['bank','annual'].map(name => ({name,matches:compared[name].matches.length,missing:compared[name].missing}));
}

export function planLedger(input, compare = compareBooks, getPoint = checkpointFor, getIndices = parts => accountingCore('append', parts), classify = value => accountingCore('bookings', value)) {
  const {inquiry, checkpoint} = input;
  if (!inquiry?.throughCheckpoint || !inquiry.complete || !checkpoint ||
      keyOf(getPoint(input, inquiry.to)) !== keyOf(checkpoint) || inquiry.from !== timestamp(checkpoint.at).slice(0, 10)) {
    throw new Error('기준 거래부터 은행 조회 종료까지의 검산 자료가 필요합니다.');
  }
  const compared = compare({...input, settlement:undefined});
  if (compared.issues.length || [compared.bank, compared.annual].some(b => b.extraRows.length || b.conflicts.length)) {
    throw new Error(JSON.stringify(compared));
  }
  const {bank} = ledger(input, inquiry.to);
  const [bankRows, annualRows] = getIndices(appendInput(compared)).map(indices =>
    indices.map(number => inquiry.transactions[number - 1]));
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
  const bookings = classify(bookingInput(annualRows,input)).map(({explicit,inferred}) => {
    if (explicit != null) return input.classifications[explicit];
    if (inferred == null) return null;
    const row = input.annual.values[inferred];
    return {content:row[4],category:'회비수입',memo:'2026년도 회비',uuid:row[12]};
  });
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

export function closingInput(input, compared) {
  const {bank, annual} = ledger(input, input.inquiry.to);
  const footer = bankFooter(input, bank.at(-1));
  const amounts = cells => ({debit:won(cells[2], {blankIsZero:true}), credit:won(cells[3], {blankIsZero:true})});
  return {
    firstRow:input.bank.firstRow, matched:compared.matched, difference:compared.totals?.difference,
    amounts:bank.map(({row}) => amounts(cellsAt(input.bank,row))),
    footer:{debit:won(footer[2]),credit:won(footer[3])},
    last:input.inquiry.last, bankLast:bank.at(-1), annualLast:annual.at(-1),
  };
}

export function verifyLedger(input, compare = compareBooks, close = value => accountingCore('closing',value)) {
  const compared = compare(input);
  const {matchesFooter, complete} = close(closingInput(input,compared));
  const last = input.inquiry.last;
  for (const type of ['bank', 'annual']) {
    const part = compared[type];
    part.matchedCount = part.matches.length;
    part.lastMatchedRow = part.matches.at(-1)?.row;
    delete part.matches;
  }
  return {...compared, complete, matchesFooter, last, checkpoint:complete ? last : input.checkpoint};
}
