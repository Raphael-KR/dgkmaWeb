import { accountingCore } from '../../../../scripts/lib/accounting-core.mjs';
import { compareBooks, keyOf, ledgerEntries } from '../../dgkma-bank-ledger/scripts/compare-ibk.mjs';
import { day, timestamp, won, serial } from '../../dgkma-bank-ledger/scripts/ibk-transactions.mjs';
import {
  annualSpreadsheetId, bankSheetId as bankId, bankSpreadsheetId, firstMemberPivotYear, ledgerYearConfig, uuidStartYear,
} from '../../../../scripts/lib/dues-year-config.mjs';
import { annualLocation, prepareBooks } from './ledger-years.mjs';

function ledger(input, to) {
  day(to);
  return Object.fromEntries(['bank', 'annual'].map(type => {
    const {found, issues} = ledgerEntries(input[type], type, uuidStartYear + '-01-01', to);
    if (issues.length || !found.length) throw new Error(type + ' 실거래 확인: ' + issues.join(', '));
    return [type, found];
  }));
}

export function checkpointInput(raw, to) {
  const input = prepareBooks(raw,to);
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

// A transaction date selects the tab. A different dues year must have
// independent evidence. The website QUERY expects the canonical H-cell text.
function evidence(row, explicit) {
  const year = Number(row.at.slice(0,4));
  const token = /(?<!\d)(?:(?:20)?\d{2}년도?|전년도?|작년|지난해|내년|다음해|차년도?|금년도?|올해)분?/g;
  const text = [row.description,row.bankMemo,explicit?.memo].map(label);
  const hints = new Set();
  const indicatedYear = v => {
    if (/^(전년|작년|지난해)/.test(v)) return year - 1;
    if (/^(내년|다음해|차년)/.test(v)) return year + 1;
    if (/^(금년|올해)/.test(v)) return year;
    const n = Number.parseInt(v,10);
    return n < 100 ? 2000 + n : n;
  };
  for (const value of text) {
    for (const hint of value.match(token) ?? []) hints.add(indicatedYear(hint));
  }
  const ambiguous = hints.size > 1 || (!hints.size && text.some(v => /선납|미납|소급|이월|전년|차년|\d{2}분|(?<!\d)20\d{2}(?!\d)/.test(v)))
    || (explicit?.memo && !hints.size && text[2] !== '회비');
  const duesYear = hints.size ? [...hints][0] : year;
  const description = text[0].replace(token,'').replace(/선납/g,'');
  return {ambiguous,duesYear,description};
}

export function bookingInput(rows,input) {
  return {
    candidateRows:input.annual.values.flatMap((row,index) => {
      if (row[5] !== '회비수입' || !row[12]) return [];
      const m = String(row[4]).match(/^(\d+기\s+\S+)(?:\s|$)/);
      return m ? [{index,id:row[12],label:label(m[1])+'회비'}] : [];
    }),
    explicitKeys:(input.classifications ?? []).map(keyOf),
    incoming:rows.map(r => {
      const {description:memo,ambiguous} = evidence(r);
      return {key:keyOf({...r,amount:r.credit-r.debit}),label:r.credit && !ambiguous && /^\d+기.+회비$/.test(memo) ? memo : null};
    }),
  };
}

export function appendInput(compared) {
  return ['bank','annual'].map(name => ({name,matches:compared[name].matches.length,missing:compared[name].missing}));
}

export function planLedger(raw, compare = compareBooks, getPoint = checkpointFor, getIndices = parts => accountingCore('append', parts), classify = value => accountingCore('bookings', value)) {
  const {inquiry, checkpoint} = raw;
  if (!inquiry?.throughCheckpoint || !inquiry.complete || !checkpoint ||
      keyOf(getPoint(raw, inquiry.to)) !== keyOf(checkpoint) || inquiry.from !== timestamp(checkpoint.at).slice(0, 10)) {
    throw new Error('기준 거래부터 은행 조회 종료까지의 검산 자료가 필요합니다.');
  }
  const input = prepareBooks(raw);
  const keys = new Set();
  let previous;
  for (const row of inquiry.transactions) {
    const amount = row.credit - row.debit;
    const key = keyOf({...row,amount});
    if (timestamp(row.at) !== row.at || row.at.slice(0,10) > inquiry.to ||
        (previous && (previous.at > row.at || previous.balance + amount !== row.balance)) ||
        keys.has(key)) throw new Error('중복 거래 또는 거래시각·연속 잔액 불일치');
    keys.add(key);
    previous = row;
  }
  if (!previous || keyOf(inquiry.last) !== keyOf({...previous,amount:previous.credit - previous.debit}) ||
      keyOf(checkpoint) !== keyOf({...inquiry.transactions[0],amount:inquiry.transactions[0].credit - inquiry.transactions[0].debit})) {
    throw new Error('은행 조회의 첫 거래와 마지막 거래를 확인하세요.');
  }
  const classified = (input.classifications ?? []).map(keyOf);
  if (new Set(classified).size !== classified.length) throw new Error('같은 거래에 복수의 분류가 있습니다.');
  const compared = compare({...input, settlement:undefined});
  if (compared.issues.length || [compared.bank, compared.annual].some(b => b.extraRows.length || b.conflicts.length)) {
    throw new Error(JSON.stringify(compared));
  }
  const {bank} = ledger(input, inquiry.to);
  const [bankRows, annualRows] = getIndices(appendInput(compared)).map(indices =>
    indices.map(number => inquiry.transactions[number - 1]));
  const bankLast = bank.at(-1);
  const previousSequence = won(cellsAt(input.bank, bankLast.row)[0]);
  const out = {bank:{spreadsheet_id:bankSpreadsheetId, requests:[]}, annual:{spreadsheet_id:annualSpreadsheetId, requests:[]}};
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
  const bookings = classify(bookingInput(annualRows,input)).map(({explicit,inferred}, i) => {
    const booking = explicit == null ? null : input.classifications[explicit];
    if (booking && booking.category !== '회비수입') return booking;
    if (!booking && inferred == null) return null;
    const {ambiguous,duesYear} = evidence(annualRows[i],booking);
    if (ambiguous) {
      if (booking) throw new Error('거래의 귀속연도와 수동 분류 근거를 확인하세요.');
      return null;
    }
    const memo = duesYear + '년도 회비';
    if (input.annualBooks && (!input.pivots?.annual.includes(memo) ||
        (duesYear >= firstMemberPivotYear && !input.pivots?.member.includes(memo)))) {
      throw new Error(memo + '를 회비수입 피벗 필터에 포함한 뒤 기장하세요.');
    }
    if (booking) return {...booking,memo};
    const row = input.annual.values[inferred];
    // A confirmed identity can carry over. An officer title cannot.
    const labels = new Set(input.annual.values.filter(cells =>
      cells[12] === row[12] && cells[5] === '회비수입' && cells[6] === memo
    ).map(cells => cells[4]));
    const content = labels.size === 1 ? [...labels][0] : String(row[4]).match(/^\d+기\s+\S+/)?.[0];
    if (!content) return null;
    return {content,category:'회비수입',memo,uuid:row[12]};
  });
  const unclassified = [];
  const tabs = input.annualBooks ?? [{...input,...ledgerYearConfig(to.slice(0,4))}];
  let planned = 0;
  for (const [i,tab] of tabs.entries()) {
    const {year,annual,sheetId} = tab;
    const rows = annualRows.flatMap((r,index) => Number(r.at.slice(0,4)) === year ? [{r,b:bookings[index]}] : []);
    const lastOffset = Math.max(0,annual.values.findLastIndex((r,index) =>
      index > 0 && timestamp(r[0])?.slice(0,4) === String(year) && !/이월/.test(String(r[1]))));
    const first = annual.firstRow + lastOffset + 1;
    if (rows.length) {
      const next = annual.values.slice(lastOffset + 1,lastOffset + 1 + rows.length);
      if (first + rows.length - 1 > tab.annualGridRows ||
          !next.every(r => [...r.slice(0,8),r[12],r[13]].every(c => c == null || c === '')) ||
          (lastOffset && rows[0].r.at < timestamp(annual.values[lastOffset][0]))) {
        throw new Error(year + ' 장부 시간순 입력 위치·빈 범위·이월행을 확인하세요.');
      }
      const following = input.balances?.[i+1];
      if (following && rows.at(-1).r.balance !== following.opening) {
        // Only the already reconciled numeric carry in a still-empty year
        // can advance with this batch. Preserve formula cells and recheck.
        const nextTab = tabs[i+1];
        if (nextTab.annual.values.slice(1).some(row => timestamp(row[0])) || i + 2 < tabs.length) {
          throw new Error('이후 거래가 있어 전기이월을 변경할 수 없습니다.');
        }
        if (!String(nextTab.openingCell).startsWith('=')) {
          if (nextTab.openingCell !== following.opening) throw new Error('전기이월 원본 값을 확인하세요.');
          out.annual.requests.push(update(nextTab.sheetId, 4, 4, [[rows.at(-1).r.balance]]));
        }
      }
      out.annual.requests.push(update(sheetId, first, 2, rows.map(({r,b}) => [
        serial(r.at), r.credit ? '수입' : '지출', r.credit - r.debit, r.balance,
        b?.content ?? r.description, b?.category, b?.memo, '기업',
      ])));
      out.annual.requests.push(update(sheetId, first, 14, rows.map(({b}) => [b?.uuid])));
      planned += rows.length;
      for (const [index,{r,b}] of rows.entries()) {
        if (!b?.category || b.category === '회비수입' && !b.uuid) {
          unclassified.push({year,row:first + index,at:r.at,amount:r.credit-r.debit,description:r.description});
        }
      }
    }
    if (year < Number(inquiry.from.slice(0,4))) continue;
    const through = year === Number(to.slice(0,4)) ? to : year + '-12-31';
    const heading = through.split('-').map(Number).join('. ') + '. 조회 기준';
    if (tab.annualHeading !== heading) out.annual.requests.push(update(sheetId, 1, 8, [[heading]]));
  }
  if (planned !== annualRows.length) throw new Error('거래연도별 기입 대상 누락');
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

export function verifyLedger(raw, compare = compareBooks, close = value => accountingCore('closing',value)) {
  const input = prepareBooks(raw);
  const compared = compare(input);
  const {matchesFooter, complete} = close(closingInput(input,compared));
  const last = input.inquiry.last;
  for (const type of ['bank', 'annual']) {
    const part = compared[type];
    part.matchedCount = part.matches.length;
    part.lastMatchedRow = part.matches.at(-1)?.row;
    if (type === 'annual' && input.offsets && part.lastMatchedRow != null) {
      const {year,row} = annualLocation(input,part.lastMatchedRow);
      part.lastMatchedYear = year;
      part.lastMatchedRow = row;
    }
    delete part.matches;
  }
  return {...compared, balances:input.balances, complete, matchesFooter, last, checkpoint:complete ? last : input.checkpoint};
}
