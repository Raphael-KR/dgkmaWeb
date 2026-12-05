import { timestamp, won } from "../.agents/skills/dgkma-bank-ledger/scripts/ibk-transactions.mjs";

function value(row, index) {
  const cell = row[index]?.effectiveValue ?? row[index]?.userEnteredValue;
  return cell?.numberValue ?? cell?.stringValue ?? "";
}

function driveId(uri) {
  if (!uri) return null;
  let url;
  try {
    url = new URL(uri);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.hostname === "docs.google.com")
    return (
      url.pathname.match(
        /^\/(?:document|spreadsheets|presentation)\/(?:u\/\d+\/)?d\/([\w-]+)/,
      )?.[1] ?? null
    );
  if (url.hostname !== "drive.google.com") return null;
  return (
    url.pathname.match(/^\/file\/d\/([\w-]+)(?:\/|$)/)?.[1] ??
    (url.pathname === "/open" ? url.searchParams.get("id") : null)
  );
}

function addFiles(cell, files) {
  const original = cell.userEnteredValue;
  let text = original?.stringValue ?? "";
  const baseLink = cell.userEnteredFormat?.textFormat?.link;
  const runs = (cell.textFormatRuns ?? []).map((run) => ({
    startIndex: run.startIndex ?? 0,
    format: { ...(baseLink ? { link: baseLink } : {}), ...run.format },
  }));
  const ids = new Set(
    [
      cell.hyperlink,
      baseLink?.uri,
      text,
      ...runs.map((run) => run.format.link?.uri),
      ...(cell.chipRuns ?? []).map((run) => run.chip?.richLinkProperties?.uri),
    ]
      .map(driveId)
      .filter(Boolean),
  );
  const missing = [];
  for (const { id, url, label } of files) {
    if (!id || driveId(url) !== id || !label?.trim() || /[\r\n]/.test(label))
      throw new Error("증빙 파일 ID·링크·표시 이름을 확인하세요.");
    if (!ids.has(id)) {
      missing.push({ url, label });
      ids.add(id);
    }
  }
  if (!missing.length) return null;
  if (cell.chipRuns?.length || (original && original.stringValue === undefined)) {
    throw new Error("기존 칩 또는 수식과 새 링크를 함께 표시할 방법을 확인하세요.");
  }
  if (text && (baseLink || (!runs.length && cell.hyperlink)) && runs[0]?.startIndex !== 0) {
    runs.unshift({ startIndex: 0, format: { link: baseLink ?? { uri: cell.hyperlink } } });
  }
  for (const { url, label } of missing) {
    if (text) {
      if (runs.at(-1)?.startIndex === text.length) runs.pop();
      runs.push({ startIndex: text.length, format: {} });
      text += " · ";
    }
    runs.push({ startIndex: text.length, format: { link: { uri: url } } });
    text += label;
  }
  return { userEnteredValue: { stringValue: text }, textFormatRuns: runs };
}

function locate(rows, target) {
  const at = timestamp(target.at);
  if (
    !at ||
    !target.account ||
    !Number.isSafeInteger(target.amount) ||
    !Number.isSafeInteger(target.balance)
  )
    return [];
  const matches = [...rows].filter(
    ([, row]) =>
      value(row, 7) === target.account &&
      timestamp(value(row, 0)) === at &&
      value(row, 3) !== "" &&
      won(value(row, 2)) === target.amount &&
      won(value(row, 3)) === target.balance,
  );
  if (matches.length !== 1 || !target.detail) return matches;
  const [[parent, row]] = matches;
  if (value(row, 1) !== "분개" && value(row, 5) !== "분개") return [];
  const found = [];
  for (let n = parent + 1; rows.has(n); n++) {
    const detail = rows.get(n),
      expected = target.detail;
    if (value(detail, 3) !== "" || timestamp(value(detail, 0)) !== at) break;
    if (
      value(detail, 4) === expected.content &&
      won(value(detail, 2)) === expected.amount &&
      (expected.uuid == null || value(detail, 12) === expected.uuid) &&
      (expected.memo == null || value(detail, 6) === expected.memo)
    )
      found.push([n, detail]);
  }
  return found;
}

let input = "";
for await (const chunk of process.stdin.setEncoding("utf8")) input += chunk;
const { grid, year, targets } = JSON.parse(input);
if (grid.spreadsheetId !== "1aStEZeCSHIUqS4W81umlW8B3pMCJpx-u5Oe_IHcD49k")
  throw new Error("일반계좌 거래내역 문서를 확인하세요.");
const sheet = grid.sheets.find((s) => s.properties.title === String(year));
if (
  !sheet ||
  !sheet.data.some(
    (d) =>
      d.startRow === 2 &&
      d.startColumn === 14 &&
      value(d.rowData?.[0]?.values ?? [], 0) === "지출증빙",
  )
) {
  throw new Error("연도 시트의 O3 지출증빙 헤더를 다시 읽으세요.");
}
const rows = new Map();
for (const block of sheet.data.filter((d) => d.startColumn === 1)) {
  (block.rowData ?? []).forEach((r, i) => rows.set((block.startRow ?? 0) + i + 1, r.values ?? []));
}
const changes = new Map(),
  pending = [];
for (const target of targets) {
  const matches = locate(rows, target);
  if (matches.length !== 1) {
    pending.push({
      at: target.at,
      rows: matches.map(([n]) => n),
      reason: "거래 또는 분개 귀속 확인",
    });
    continue;
  }
  const [[n, cells]] = matches;
  try {
    const updated = addFiles(changes.get(n) ?? cells[13] ?? {}, target.files);
    if (updated) changes.set(n, updated);
  } catch (error) {
    pending.push({ at: target.at, rows: [n], reason: error.message });
  }
}
const requests = [...changes].map(([n, cell]) => ({
  updateCells: {
    start: { sheetId: sheet.properties.sheetId, rowIndex: n - 1, columnIndex: 14 },
    rows: [{ values: [cell] }],
    fields: "userEnteredValue,textFormatRuns,userEnteredFormat.textFormat.link",
  },
}));
process.stdout.write(JSON.stringify({ requests, pending }) + "\n");
