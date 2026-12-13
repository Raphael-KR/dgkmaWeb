import {
  annualSpreadsheetId, bankSheetId, bankSpreadsheetId, duesLayout, ledgerYearConfig, resolveAnnualSheet, uuidStartYear,
} from '../../../../scripts/lib/dues-year-config.mjs';
import { day, timestamp, warmColumn, won } from '../../dgkma-bank-ledger/scripts/ibk-transactions.mjs';
import { ledgerEntries } from '../../dgkma-bank-ledger/scripts/compare-ibk.mjs';

export function ledgerSchema(to) {
  const end = Number(day(to).slice(0, 4));
  if (end < uuidStartYear) throw new Error('UUID 도입 전 거래는 마감 장부를 확인하세요.');
  const years = Array.from({length:end - uuidStartYear + 1}, (_,i) => ledgerYearConfig(uuidStartYear + i));
  return {bankSpreadsheetId, annualSpreadsheetId, bankSheetId, duesLayout, years};
}

const clean = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, '');
const columns = header => Array.from({length:8}, (_,i) => clean(header?.[i]));

// The native comparator and allocation checker take a contiguous row range.
// Use that range only for in-memory comparison. All writes and reported rows
// use the original tab id and physical row, including split details.
export function prepareBooks(input, to = input.inquiry.to) {
  const {years} = ledgerSchema(to);
  if (!input.annualBooks) {
    // Old single-year snapshots do not identify any new tab.
    if (years.length !== 1 || years[0].sheetId == null) throw new Error('연도별 원장과 탭 ID가 필요합니다.');
    return input;
  }
  const tabs = input.annualBooks;
  const baseline = columns(tabs[0]?.header);
  if (tabs.length !== years.length || new Set(tabs.map(t => t.sheetId)).size !== tabs.length ||
      baseline.some(v => !v)) throw new Error('연도 장부의 탭과 열을 확인하세요.');
  const metadata = tabs.map(({title,sheetId}) => ({properties:{title,sheetId}}));
  const values = [], offsets = [], balances = [];
  let previous;
  for (const [i, expected] of years.entries()) {
    const tab = tabs[i];
    const {year,annual,header,settlement} = tab;
    const {sheetId} = resolveAnnualSheet(metadata, expected.year);
    if (year !== expected.year || sheetId !== tab.sheetId || annual.firstRow !== 4 ||
        columns(header).some((v,j) => v !== baseline[j]) || clean(header[12]) !== '동문UUID' ||
        !Number.isSafeInteger(tab.annualGridRows) || tab.annualGridRows < 5 ||
        ![annual.values[0]?.[1],annual.values[0]?.[4],annual.values[0]?.[5]].some(v => /^(전기)?이월(금)?$/.test(clean(v)))) {
      throw new Error(expected.title + ' 장부의 열·UUID·이월행을 확인하세요.');
    }
    const opening = won(annual.values[0][2]);
    // The carry row may be dated January 1 and have no transaction balance.
    // Exclude it before parsing movements, including on a zero-activity day.
    const movements = {firstRow:annual.firstRow + 1,values:annual.values.slice(1)};
    const {found, issues} = ledgerEntries(movements, 'annual', year + '-01-01', year + '-12-31');
    if (issues.length || (previous != null && opening !== previous)) {
      throw new Error(year + ' 장부의 거래 또는 직전 기말잔액과 기초잔액을 확인하세요.');
    }
    const closing = found.at(-1)?.balance ?? opening;
    const checksum = won(settlement.checksum), pivot = won(settlement.pivot);
    if (checksum !== pivot || closing - opening !== checksum) {
      throw new Error(year + ' 기초·기말잔액 차이, 체크썸, 피벗 총계가 일치하지 않습니다.');
    }
    const offset = values.length;
    offsets.push({year, offset, length:annual.values.length});
    for (const [index,row] of annual.values.entries()) {
      const at = timestamp(row[0]);
      // A settled year may display a later receipt. It is not a second payment.
      if (index === 0 || at && at.slice(0,4) !== String(year)) {
        if (index !== 0 && ['기업','기업은행'].includes(clean(row[7])) && row[3] != null && row[3] !== '') {
          throw new Error(year + ' 장부에 거래연도가 다른 기업은행 실거래가 있습니다.');
        }
        values.push([]);
      } else {
        if (at && at.slice(0,10) > to) throw new Error('조회 종료일 이후의 장부 거래가 있습니다.');
        values.push(row);
      }
    }
    balances.push({year,opening,closing,checksum,pivot});
    previous = closing;
  }
  warmColumn('timestamp',input.bank.values.map(row => row[1]));
  if (input.bank.values.some(row => timestamp(row[1])?.slice(0,10) > to)) {
    throw new Error('기업은행 원장의 조회 종료일이 앞선 상태입니다.');
  }
  const latest = balances.at(-1);
  const settlement = {...latest,closing:input.inquiry?.last.balance ?? latest.closing};
  return {...input,annual:{firstRow:4,values},offsets,balances,openingBalance:latest.opening,settlement};
}

export function annualLocation(prepared, row) {
  const offset = row - prepared.annual.firstRow;
  const tab = prepared.offsets.find(t => offset >= t.offset && offset < t.offset + t.length);
  if (!tab) throw new Error('거래가 속한 연도 장부 행을 확인하세요.');
  return {year:tab.year,row:row - tab.offset};
}

export function physicalScope(prepared, scope) {
  if (!scope || !prepared.offsets) return scope;
  for (const entry of scope.entries) {
    const origin = annualLocation(prepared,entry.row);
    if (origin.year !== Number(entry.at.slice(0,4))) throw new Error('입금일과 거래 장부의 연도가 다릅니다.');
    entry.row = origin.row;
    entry.feeRows = entry.feeRows.map(row => {
      const detail = annualLocation(prepared,row);
      if (detail.year !== origin.year) throw new Error('원거래와 분개 연도가 다릅니다.');
      return detail.row;
    });
  }
  for (const item of scope.unclassified) Object.assign(item,annualLocation(prepared,item.row));
  return scope;
}
