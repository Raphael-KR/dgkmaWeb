import { isDeepStrictEqual } from "node:util";
import { google } from "googleapis";
import { developmentClient } from "../lib/dues-db-preview.mjs";
import { normalizeDuesRows } from "../lib/dues-source.mjs";
import { annualSpreadsheetId as spreadsheetId, duesLayout } from "../lib/dues-year-config.mjs";

// Read the live 2026 sheet. Only the initial import is tied to the reviewed counts.
const year = 2026;
const notice = { title: "2026 권리회원 납부현황", sheetId: 291120261 };
const reviewedImport = { members: 221, monthly: 49, fixed: 2, basis: 8 };
const headers = [
  "기수",
  "성명",
  "회비 구분",
  "납부 방식",
  "적용 기준액",
  "2026년도 납부액",
  "납부횟수",
  "미납액",
  "납부 상태",
  "올해 낸 2025년도분",
  "월 약정액",
  "개인 고정 기준액",
  "개인별 약정·적용 근거",
  "원장 대조명 예외",
  "동문 UUID",
];
const categories = ["일반", "이사", "부회장", "감사", "총회의장", "회장", "수석부회장"];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const blank = (value) => value == null || value === "";
const positive = (value) => Number.isSafeInteger(value) && value > 0 && value <= 2147483647;
const normalized = (value) => String(value ?? "").replace(/\s+/gu, "");
const role = (category) => (category === "일반" ? "일반회원" : category);
let stage = "arguments";

function requireMatch(condition) {
  if (!condition) throw new Error("notice-check");
}

async function readSheets() {
  stage = "sheets-auth";
  const { GOOGLE_SERVICE_ACCOUNT_EMAIL: client_email, GOOGLE_PRIVATE_KEY } = process.env;
  requireMatch(client_email && GOOGLE_PRIVATE_KEY);
  const auth = new google.auth.GoogleAuth({
    credentials: { client_email, private_key: GOOGLE_PRIVATE_KEY.replace(/\\n/g, "\n") },
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });
  const service = google.sheets({ version: "v4", auth }).spreadsheets;
  stage = "sheets-read";
  // Read both grids and their actual tab identities from one spreadsheet response.
  const { data } = await service.get({
    spreadsheetId,
    ranges: ["'" + notice.title + "'!A1:O", "'" + duesLayout.title + "'!A1:J"],
    fields: "spreadsheetId,sheets(properties(title,sheetId),data(rowData(values(effectiveValue))))",
  });
  requireMatch(data.spreadsheetId === spreadsheetId);
  function grid({ title, sheetId }) {
    const tab = data.sheets.find(
      ({ properties }) => properties.title === title && properties.sheetId === sheetId,
    );
    requireMatch(tab?.data?.length === 1);
    return tab.data[0].rowData.map((row) =>
      (row.values ?? []).map(({ effectiveValue: v }) => {
        requireMatch(!v?.errorValue);
        return v?.numberValue ?? v?.stringValue ?? v?.boolValue ?? "";
      }),
    );
  }
  stage = "notice-source";
  const notices = parseNotices(grid(notice));
  stage = "ledger-source";
  const ledger = grid(duesLayout);
  requireMatch(ledger[0]?.[8] === "동문 UUID");
  const rows = normalizeDuesRows(ledger);
  const source = new Map();
  for (const row of rows) {
    const receivedYear = Number(row.occurredAt.slice(0, 4));
    if (row.year !== year && !(row.year === year - 1 && receivedYear === year)) continue;
    requireMatch(row.ledgerMemberId !== undefined);
    add(source, row.ledgerMemberId, row.year, row.amount);
  }
  requireMatch(source.size > 0);
  return { notices, source };
}

function parseNotices(grid) {
  stage = "notice-headers";
  requireMatch(headers.every((header, i) => normalized(grid[4]?.[i]) === normalized(header)));
  const result = new Map();
  const rows = grid.slice(5).filter((row) => !row.every(blank));
  for (const row of rows) {
    // The footer moves when the office changes the notice list.
    if (
      row === rows.at(-1) &&
      [2, 3, 10, 11, 12, 13, 14].every((i) => blank(row[i])) &&
      /^(?:합계|총계|계)$/.test(normalized(row[0]) + normalized(row[1]))
    )
      continue;
    stage = "notice-identity";
    requireMatch(typeof row[14] === "string" && uuidPattern.test(row[14]));
    const member_id = row[14].toLowerCase();
    requireMatch(!result.has(member_id));
    stage = "notice-terms";
    const [, , dues_category, payment_method, , , , , , , monthly, fixed, evidence] = row;
    requireMatch(categories.includes(dues_category));
    requireMatch(["일시납", "월납", "월납·외래교수회"].includes(payment_method));
    requireMatch((blank(monthly) || positive(monthly)) && (blank(fixed) || positive(fixed)));
    requireMatch(payment_method === "일시납" || positive(monthly) || positive(fixed));
    requireMatch(blank(evidence) || (typeof evidence === "string" && evidence.trim()));
    const term = {
      year,
      member_id,
      valid_from: year + "-01-01",
      valid_until: year + "-12-31",
      dues_category,
      payment_method,
      monthly_amount: blank(monthly) ? null : monthly,
      annual_fixed_amount: blank(fixed) ? null : fixed,
      basis: blank(evidence) ? null : evidence,
      source_ref: spreadsheetId + "#gid=" + notice.sheetId,
    };
    result.set(member_id, { term, calculated: row.slice(4, 10) });
  }
  stage = "notice-coverage";
  requireMatch(result.size > 0);
  return result;
}

function coverage(notices) {
  const count = (key) => [...notices.values()].filter(({ term }) => term[key] != null).length;
  return {
    members: notices.size,
    monthly: count("monthly_amount"),
    fixed: count("annual_fixed_amount"),
    basis: count("basis"),
  };
}

function totals() {
  return { paid: 0, count: 0, prior: 0, priorCount: 0 };
}

function add(byMember, id, duesYear, amount) {
  requireMatch(positive(amount));
  const entry = byMember.get(id) ?? totals();
  if (duesYear === year) {
    entry.paid += amount;
    entry.count++;
  } else {
    entry.prior += amount;
    entry.priorCount++;
  }
  byMember.set(id, entry);
}

async function readLedger(client) {
  const { rows } = await client.query(
    `
    SELECT p.user_id, p.year, p.amount, p.status = 'ledger_staged'
      AND p.type = '연회비' AND p.user_id IS NOT NULL AS linked
    FROM public.payments p LEFT JOIN public.dues_receipts r ON r.id = p.dues_receipt_id
    WHERE (p.dues_receipt_id IS NOT NULL OR (p.type = '연회비' AND p.status = 'completed'))
      AND (p.year = $1 OR (p.year = $1 - 1 AND extract(year FROM r.received_on) = $1))
    UNION ALL
    SELECT NULL, r.unallocated_year, r.amount, true
    FROM public.dues_receipts r
    WHERE r.unallocated_year = $1
      OR (r.unallocated_year = $1 - 1 AND extract(year FROM r.received_on) = $1)`,
    [year],
  );
  const ledger = new Map();
  let conflicts = 0;
  for (const row of rows) {
    if (!row.linked) conflicts++;
    else add(ledger, row.user_id, row.year, row.amount);
  }
  return { ledger, conflicts };
}

async function readTerms(client) {
  const { rows } = await client.query(
    `
    SELECT year, member_id, to_char(valid_from,'YYYY-MM-DD') AS valid_from,
           to_char(valid_until,'YYYY-MM-DD') AS valid_until, dues_category, payment_method,
           monthly_amount, annual_fixed_amount, basis, source_ref
    FROM public.dues_notice_terms WHERE year = $1`,
    [year],
  );
  const stored = new Map(rows.map((term) => [term.member_id, term]));
  requireMatch(stored.size === rows.length);
  return stored;
}

async function compare(client, { notices, source }) {
  stage = "notice-members";
  const { rowCount } = await client.query(
    `
    SELECT id FROM public.users
    WHERE id = ANY($1::uuid[]) AND alumni_status NOT IN ('동문회 탈퇴자','사망')`,
    [[...notices.keys()]],
  );
  stage = "notice-rates";
  const { rows } = await client.query(
    `
    SELECT DISTINCT ON (role) role, annual FROM public.dues_rates
    WHERE year = $1 AND effective_on <= least(make_date($1,12,31),
                                             (now() AT TIME ZONE 'Asia/Seoul')::date)
    ORDER BY role, effective_on DESC, version DESC`,
    [year],
  );
  const rates = new Map(rows.map((row) => [row.role, row.annual]));
  requireMatch(categories.every((c) => positive(rates.get(role(c)))));
  stage = "notice-compare";
  const { ledger, conflicts } = await readLedger(client);
  const stored = await readTerms(client);
  const missing = [];
  const differences = {
    unavailableMembers: notices.size - rowCount,
    conflictingPayments: conflicts,
    ledgerGroups: 0,
    target: 0,
    paid: 0,
    count: 0,
    unpaid: 0,
    status: 0,
    prior: 0,
    changedTerms: 0,
    unexpectedTerms: 0,
  };
  const summary = {
    ...coverage(notices),
    stored: stored.size,
    zeroPaid: 0,
    outsideMembers: 0,
    outside: totals(),
    unallocated: ledger.get(null) ?? totals(),
    all: totals(),
  };
  for (const id of new Set([...source.keys(), ...ledger.keys()])) {
    const sums = ledger.get(id);
    if (!isDeepStrictEqual(sums, source.get(id))) differences.ledgerGroups++;
    if (!sums) continue;
    const outside = id !== null && !notices.has(id);
    if (outside && sums.count) summary.outsideMembers++;
    for (const key of Object.keys(sums)) {
      summary.all[key] += sums[key];
      if (outside) summary.outside[key] += sums[key];
    }
  }
  for (const [id, { term, calculated }] of notices) {
    if (!stored.has(id)) missing.push(term);
    else if (!isDeepStrictEqual(stored.get(id), term)) differences.changedTerms++;
    stored.delete(id);
    const { paid, count, prior } = ledger.get(id) ?? totals();
    if (!count) summary.zeroPaid++;
    const target =
      term.annual_fixed_amount ??
      (term.payment_method === "일시납"
        ? rates.get(role(term.dues_category))
        : term.monthly_amount * 12);
    const unpaid = Math.max(0, target - paid);
    const status = !unpaid ? "완납" : paid ? "일부 납부" : "미납";
    for (const [i, [key, actual]] of Object.entries({
      target,
      paid,
      count,
      unpaid,
      status,
      prior,
    }).entries()) {
      if (actual !== calculated[i]) differences[key]++;
    }
  }
  differences.unexpectedTerms = stored.size;
  return { missing, report: { ...summary, missing: missing.length, differences } };
}

async function run(mode) {
  stage = "development-connection";
  const write = mode === "apply";
  const client = developmentClient({ write });
  try {
    await client.connect();
    const {
      rows: [target],
    } = await client.query("SELECT current_database() AS db");
    requireMatch(target.db === "heliumdb");
    const snapshot = await readSheets();
    if (write) {
      stage = "notice-import-coverage";
      const actual = coverage(snapshot.notices);
      if (!isDeepStrictEqual(actual, reviewedImport)) {
        console.error(JSON.stringify({ stage, expected: reviewedImport, actual }));
        throw new Error("notice-check");
      }
    }
    stage = "transaction";
    await client.query(write ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    if (write) {
      await client.query(`LOCK TABLE public.users, public.dues_rates, public.dues_receipts,
        public.payments IN SHARE MODE`);
      await client.query("LOCK TABLE public.dues_notice_terms IN SHARE ROW EXCLUSIVE MODE");
    }
    const { report, missing } = await compare(client, snapshot);
    console.log(JSON.stringify({ mode, year, ...report }));
    stage = "reconciliation";
    requireMatch(Object.values(report.differences).every((n) => n === 0));
    if (mode === "verify") requireMatch(!missing.length);
    if (write && missing.length) {
      stage = "insert";
      const result = await client.query(
        `
        INSERT INTO public.dues_notice_terms (
          year, member_id, valid_from, valid_until, dues_category, payment_method,
          monthly_amount, annual_fixed_amount, basis, source_ref
        )
        SELECT year, member_id, valid_from, valid_until, dues_category, payment_method,
               monthly_amount, annual_fixed_amount, basis, source_ref
        FROM jsonb_populate_recordset(NULL::public.dues_notice_terms,$1::jsonb)`,
        [JSON.stringify(missing)],
      );
      requireMatch(result.rowCount === missing.length);
      stage = "verify-in-transaction";
      const stored = await readTerms(client);
      requireMatch(stored.size === snapshot.notices.size);
      for (const [id, { term }] of snapshot.notices)
        requireMatch(isDeepStrictEqual(stored.get(id), term));
    }
    stage = "commit";
    await client.query("COMMIT");
    if (write) console.log(JSON.stringify({ committed: missing.length }));
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

try {
  const args = process.argv.slice(2);
  requireMatch(!args.length || (args.length === 1 && ["--apply", "--verify"].includes(args[0])));
  const mode = args[0]?.slice(2) ?? "preview";
  await run(mode);
  if (mode === "apply") await run("verify");
} catch {
  // Never forward Sheets responses, SQL parameters, or individual data to the operator log.
  console.error(JSON.stringify({ ok: false, stage }));
  process.exitCode = 1;
}
