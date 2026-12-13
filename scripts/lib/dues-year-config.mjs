// Shared by the bank connector and the read-only website reconciliation.
export const bankSpreadsheetId = "1d9C3cMd_0MomQtF5cfAk-9doVKRxsy8OKiO1MqvYqA0";
export const annualSpreadsheetId = "1aStEZeCSHIUqS4W81umlW8B3pMCJpx-u5Oe_IHcD49k";
export const bankSheetId = 1769184386;
export const uuidStartYear = 2026;
export const firstLedgerYear = 2022;
export const firstMemberPivotYear = 2024;
export const lastVerifiedPivotYear = 2026;

// Source A:J, annual totals K:N, member matrix Q:Z. AA starts a separate UUID report.
export const duesLayout = {
  title: "회비수입",
  sheetId: 379091912,
  projectionAnchor: "A401",
  annualAnchor: "K2",
  memberAnchor: "Q1",
  annualStart: 10,
  annualEnd: 14,
  memberStart: 16,
  memberEnd: 26,
};

export function duesGridSections(row) {
  return [
    row.slice(0, duesLayout.annualEnd),
    row.slice(duesLayout.memberStart, duesLayout.memberEnd),
  ];
}

// A prepayment changes the dues year, never the list of required bank tabs.
export function annualRanges(sheets, withAnnual, throughYear) {
  const first = withAnnual ? firstLedgerYear : uuidStartYear;
  const ranges = new Map();
  for (let year = first; year <= throughYear; year++) {
    const { title } = resolveAnnualSheet(sheets, year);
    ranges.set(title, `'${title}'!B2:${year >= uuidStartYear ? "N" : "I"}`);
  }
  return ranges;
}

// Pin only tabs whose identity has been verified. New tabs must be located
// by their exact title, then checked against the live grid before use.
const knownAnnualSheetIds = new Map([[2026, 766788766]]);

export function ledgerYearConfig(year) {
  if (!/^20\d\d$/.test(String(year))) throw new Error("연도 장부의 연도를 확인하세요.");
  return {
    year: Number(year),
    title: String(year),
    sheetId: knownAnnualSheetIds.get(Number(year)) ?? null,
  };
}

export function resolveAnnualSheet(sheets, year) {
  const config = ledgerYearConfig(year);
  const matches = sheets.filter((sheet) => sheet.properties?.title === config.title);
  const tab = matches[0]?.properties;
  if (
    matches.length !== 1 ||
    !Number.isSafeInteger(tab.sheetId) ||
    tab.sheetId < 0 ||
    (config.sheetId !== null && config.sheetId !== tab.sheetId)
  ) {
    throw new Error(config.title + " 거래 장부의 탭 이름과 ID를 확인하세요.");
  }
  return tab;
}
