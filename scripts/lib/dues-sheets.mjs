import { google } from "googleapis";
import { sheetTime } from "./dues-source.mjs";
import {
  annualRanges,
  annualSpreadsheetId as spreadsheetId,
  duesLayout,
  uuidStartYear,
} from "./dues-year-config.mjs";

function sheetsClient() {
  const { GOOGLE_SERVICE_ACCOUNT_EMAIL: client_email, GOOGLE_PRIVATE_KEY } = process.env;
  if (!client_email || !GOOGLE_PRIVATE_KEY) throw new Error("개발 Sheets 읽기 계정이 필요합니다.");
  const auth = new google.auth.GoogleAuth({
    credentials: { client_email, private_key: GOOGLE_PRIVATE_KEY.replace(/\\n/g, "\n") },
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });
  return google.sheets({ version: "v4", auth }).spreadsheets;
}

export async function readDuesSheets(withAnnual = false) {
  const service = sheetsClient();
  const meta = await service.get({ spreadsheetId, fields: "sheets(properties(title,sheetId))" });
  const sheets = meta.data.sheets;
  if (
    !sheets.some(
      ({ properties: p }) => p.title === duesLayout.title && p.sheetId === duesLayout.sheetId,
    )
  )
    throw new Error("회비수입 탭의 이름과 ID를 확인하세요.");
  const year = Number(
    new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: "Asia/Seoul" }).format(),
  );
  const byYear = annualRanges(sheets, withAnnual, year);
  const years = [...byYear.keys()];
  const ranges = [`'${duesLayout.title}'`, ...byYear.values()];
  const { data } = await service.values.batchGet({
    spreadsheetId,
    ranges,
    valueRenderOption: "UNFORMATTED_VALUE",
    dateTimeRenderOption: "SERIAL_NUMBER",
  });
  const [dues, ...annual] = data.valueRanges;
  const grid = dues.values ?? [];
  const { unidentified, carried } = compareAnnualUuids(
    grid,
    annual.map((r) => r.values ?? []),
    years,
  );
  const bank = withAnnual ? annual.flatMap((v, i) => bankEntries(v.values ?? [], years[i])) : [];
  for (const entry of bank) {
    // Grandfather the original receipt keys of prior-year dues carried into a closed report.
    const projected = carried.get(entry.statementKey);
    if (projected && entry.parts.length === 1 && entry.parts[0][2] === entry.gross) {
      entry.key = projected;
      entry.carried = true;
    }
  }
  return { grid, unidentified, bank };
}

// Prior-year dues received this year also come from this year's transaction. Preserve identical splits as a multiset.
function compareAnnualUuids(grid, annual, years) {
  if (grid[0]?.[8] !== "동문 UUID") throw new Error("회비수입 I열의 동문 UUID를 확인하세요.");
  const key = (r, at, uid) => JSON.stringify([at, r[2], r[4], r[6], uid || ""]);
  const matches = new Map(),
    carried = new Map(),
    projectedKeys = new Set(),
    unidentified = [];
  for (const [i, cells] of grid.entries()) {
    if (cells[5] !== "회비수입" || !cells[6]) continue;
    const at = sheetTime(cells[0], i + 1);
    if (Number(at.slice(0, 4)) < uuidStartYear) continue;
    const k = key(cells, at, cells[8]);
    if (!matches.has(k)) matches.set(k, []);
    matches.get(k).push(i + 1);
  }
  for (const [i, year] of years.entries()) {
    if (Number(year) < uuidStartYear) continue;
    const source = annual[i];
    if (source[1]?.[12] !== "동문 UUID") throw new Error(year + " N3 동문 UUID 헤더를 확인하세요.");
    for (let j = 2; j < source.length; j++) {
      const r = source[j],
        uid = r[12],
        row = j + 2;
      if (r[5] !== "회비수입" || !r[6]) {
        if (uid) throw new Error(year + " " + row + "행에 개인 회비와 무관한 UUID가 있습니다.");
        continue;
      }
      const at = sheetTime(r[0], row);
      if (at.slice(0, 4) !== year) continue; // The year's settlement can also display later receipts.
      const group = matches.get(key(r, at, uid));
      if (!group?.length)
        throw new Error(year + " " + row + "행의 일시·명의·회비·UUID와 회비수입이 다릅니다.");
      const output = grid[group.pop() - 1];
      if (
        r[7] &&
        Number.isSafeInteger(r[3]) &&
        !output[7] &&
        (output[3] == null || output[3] === "") &&
        Number(r[6].slice(0, 4)) < Number(year)
      ) {
        const oldKey = JSON.stringify(["", at]);
        if (projectedKeys.has(oldKey))
          throw new Error(year + " 전년도분 원입금 중복 대조 " + row + "행");
        projectedKeys.add(oldKey);
        carried.set(JSON.stringify([r[7], at]), oldKey);
      }
      if (!uid) unidentified.push({ sheet: year, row, amount: r[2] });
    }
  }
  for (const pending of matches.values()) {
    if (pending.length) throw new Error("연도별 정본에 없는 회비수입 " + pending.join(", ") + "행");
  }
  return { unidentified, carried };
}

// Only a timed, balanced bank entry in its own calendar-year tab can identify a correction.
// A split is accepted only when every contiguous detail belongs to that transfer and sums to its gross.
function singleAccount(grid) {
  const header = grid[0];
  if (header?.[0] !== "계좌번호") return null;
  // Older single-account tabs identify the bank once in C2. Never transmit its account number.
  const title = String(header[1]).trim();
  const match = /^(토스(?:뱅크)?|(?:IBK\s*)?기업(?:은행)?)\s+[\d-]+$/i.exec(title);
  if (!match) return null;
  const alias = match[1].startsWith("토스") ? "토스" : "기업";
  const otherAccount = grid.some(
    (r) => Number.isSafeInteger(r[2]) && Number.isSafeInteger(r[3]) && r[7] && r[7] !== alias,
  );
  return otherAccount ? null : alias;
}

function bankEntries(grid, year) {
  const entries = [];
  const declared = singleAccount(grid);
  const occupied = new Set();
  const repeated = new Set();
  for (let i = 0; i < grid.length; i++) {
    const [date, direction, gross, balance, , kind, , account] = grid[i];
    if (
      !Number.isSafeInteger(gross) ||
      gross <= 0 ||
      !Number.isSafeInteger(balance) ||
      !(account || declared) ||
      !["수입", "분개"].includes(direction)
    )
      continue;
    const at = sheetTime(date, i + 2);
    if (at.length <= 10 || at.slice(0, 4) !== year) continue;
    const key = JSON.stringify([account || "", at]);
    const statementKey = JSON.stringify([account || declared, at]);
    if (occupied.has(statementKey)) repeated.add(statementKey);
    occupied.add(statementKey);
    let lines = [grid[i]];
    if (direction === "분개" || kind === "분개") {
      lines = [];
      for (let j = i + 1; j < grid.length; j++) {
        const detail = grid[j];
        if (
          (detail[3] !== "" && detail[3] != null) ||
          !Number.isSafeInteger(detail[2]) ||
          !detail[0] ||
          sheetTime(detail[0], j + 2) !== at ||
          (detail[7] || declared) !== (account || declared)
        )
          break;
        lines.push(detail);
      }
      if (!lines.length || lines.reduce((sum, r) => sum + r[2], 0) !== gross) continue;
    }
    const fees = lines.filter((r) => r[5] === "회비수입");
    if (!fees.length || fees.some((r) => r[2] <= 0 || !/^\d{4}년도 회비$/.test(r[6]))) continue;
    const parts = fees.map((r) => [r[4], Number(r[6].slice(0, 4)), r[2]]);
    const split = lines[0] !== grid[i];
    const feeRows = lines.flatMap((r, offset) =>
      r[5] === "회비수입" ? [{ row: i + 2 + offset + Number(split), memberId: r[12] || null }] : [],
    );
    entries.push({
      key,
      statementKey,
      gross,
      balance,
      row: i + 2,
      parts,
      feeRows,
      facultyPaid: split && /외래교수회/.test(String(grid[i][4] ?? "")),
    });
  }
  return entries.filter((entry) => !repeated.has(entry.statementKey));
}
