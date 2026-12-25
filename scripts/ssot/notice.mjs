import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import pg from "pg";
import { google } from "googleapis";
import { developmentClient } from "../lib/dues-db-preview.mjs";
import { normalizeDuesRows } from "../lib/dues-source.mjs";
import { annualSpreadsheetId as spreadsheetId, duesLayout } from "../lib/dues-year-config.mjs";

// Only the cutover comparison reads the 2026 office sheet.
const year = 2026;
const notice = { title: "2026 권리회원 납부현황", sheetId: 291120261 };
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

class CheckError extends Error {
  constructor(reason, expected, actual) {
    super(reason);
    this.expected = expected;
    this.actual = actual;
  }
}
function requireMatch(condition, reason = "invalid-input", expected = true, actual = false) {
  if (!condition) throw new CheckError(reason, expected, actual);
}
function checkCount(expected, actual, reason) {
  requireMatch(actual === expected, reason, expected, actual);
}
const hash = (input) => createHash("sha256").update(input).digest("hex");
const byId = (map) => [...map].sort(([a], [b]) => String(a).localeCompare(String(b)));
const isDay = (day) =>
  typeof day === "string" &&
  /^20\d\d-\d\d-\d\d$/.test(day) &&
  Number.isFinite(Date.parse(day)) &&
  new Date(day).toISOString().slice(0, 10) === day;
const activeOn = (term, day) =>
  term.valid_from <= day &&
  day <= term.valid_until &&
  (!term.withdrawn_on || day < term.withdrawn_on);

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
      withdrawn_on: null,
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

function add(byMember, id, duesYear, amount, period = year) {
  requireMatch(positive(amount));
  const entry = byMember.get(id) ?? totals();
  if (duesYear === period) {
    entry.paid += amount;
    entry.count++;
  } else {
    entry.prior += amount;
    entry.priorCount++;
  }
  byMember.set(id, entry);
}

async function readLedger(client, period, cutoff) {
  const { rows } = await client.query(
    `
    SELECT p.user_id, p.year, p.amount, p.status = 'ledger_staged'
      AND p.type = '연회비' AND p.user_id IS NOT NULL AS linked
    FROM public.payments p LEFT JOIN public.dues_receipts r ON r.id = p.dues_receipt_id
    WHERE (p.dues_receipt_id IS NOT NULL OR (p.type = '연회비' AND p.status = 'completed'))
      AND (r.received_on IS NULL OR $2::date IS NULL OR r.received_on <= $2)
      AND (p.year = $1 OR (p.year = $1 - 1 AND extract(year FROM r.received_on) = $1))
    UNION ALL
    SELECT NULL, r.unallocated_year, r.amount, true
    FROM public.dues_receipts r
    WHERE ($2::date IS NULL OR r.received_on <= $2)
      AND (r.unallocated_year = $1
        OR (r.unallocated_year = $1 - 1 AND extract(year FROM r.received_on) = $1))`,
    [period, cutoff],
  );
  const ledger = new Map();
  let conflicts = 0;
  for (const row of rows) {
    if (!row.linked) conflicts++;
    else add(ledger, row.user_id, row.year, row.amount, period);
  }
  return { ledger, conflicts };
}

async function readTerms(client, period, evidence) {
  const { rows } = await client.query(
    `
    SELECT year, member_id, to_char(valid_from,'YYYY-MM-DD') AS valid_from,
           to_char(valid_until,'YYYY-MM-DD') AS valid_until, dues_category, payment_method,
           monthly_amount, annual_fixed_amount, to_char(withdrawn_on,'YYYY-MM-DD') AS withdrawn_on
           ${evidence ? ", basis, source_ref" : ""}
    FROM public.dues_notice_terms WHERE year = $1 ORDER BY member_id, valid_from`,
    [period],
  );
  return new Map(rows.map((term) => [keyOf(term), term]));
}

async function databaseState(client, day, cutoff, evidence) {
  const period = Number(day.slice(0, 4));
  stage = "notice-rates";
  const { rows } = await client.query(
    `SELECT DISTINCT ON (role) role, annual FROM public.dues_rates
     WHERE year=$1 AND effective_on <= $2::date
     ORDER BY role, effective_on DESC, version DESC`,
    [period, day],
  );
  const rates = new Map(rows.map((r) => [r.role, r.annual]));
  const valid = categories.filter((c) => positive(rates.get(role(c)))).length;
  if (rates.size || !cutoff) checkCount(categories.length, valid, "annual-rates");
  stage = "receipt-allocations";
  const { ledger, conflicts } = await readLedger(client, period, cutoff);
  stage = "notice-terms";
  const stored = await readTerms(client, period, evidence);
  const active = at(stored, day);
  return { day, period, rates, ledger, conflicts, stored, active };
}

const keyOf = (t) => t.member_id + "/" + t.valid_from;
function at(stored, day) {
  const active = new Map();
  for (const term of stored.values())
    if (activeOn(term, day)) {
      requireMatch(!active.has(term.member_id), "overlap");
      active.set(term.member_id, term);
    }
  return active;
}

function calculate(term, rates, { paid, count, prior }) {
  const target =
    term.annual_fixed_amount ??
    (term.payment_method === "일시납"
      ? rates.get(role(term.dues_category))
      : term.monthly_amount * 12);
  const unpaid = Math.max(0, target - paid);
  return {
    target,
    paid,
    count,
    unpaid,
    status: !unpaid ? "완납" : paid ? "일부 납부" : "미납",
    prior,
  };
}

// The notice list controls the breakdown, never which deposits count.
function summary({ ledger, rates, stored, active, period, day, conflicts }) {
  stage = "notice-summary";
  const report = {
    year: period,
    day,
    stored: stored.size,
    active: active.size,
    ended: [...stored.values()].filter(
      (t) => t.valid_until < day || (t.withdrawn_on && t.withdrawn_on <= day),
    ).length,
    conflictingPayments: conflicts,
    inside: totals(),
    outside: totals(),
    unallocated: ledger.get(null) ?? totals(),
    all: totals(),
    insideMembers: 0,
    outsideMembers: 0,
    zeroPaid: 0,
    assessment: rates.size ? "부과" : "부과 전",
    ...(rates.size ? { target: 0, unpaid: 0, status: { 완납: 0, "일부 납부": 0, 미납: 0 } } : {}),
  };
  for (const [id, sums] of ledger) {
    const included = active.has(id);
    if (id !== null && sums.count) report[included ? "insideMembers" : "outsideMembers"]++;
    for (const key of Object.keys(sums)) {
      report.all[key] += sums[key];
      if (id !== null) report[included ? "inside" : "outside"][key] += sums[key];
    }
  }
  for (const [id, term] of active) {
    const payments = ledger.get(id) ?? totals();
    if (!payments.count) report.zeroPaid++;
    if (!rates.size) continue;
    const row = calculate(term, rates, payments);
    report.target += row.target;
    report.unpaid += row.unpaid;
    report.status[row.status]++;
  }
  checkCount(active.size, report.insideMembers + report.zeroPaid, "member-total");
  for (const key of Object.keys(report.all))
    checkCount(
      report.all[key],
      report.inside[key] + report.outside[key] + report.unallocated[key],
      "total-" + key,
    );
  return report;
}

async function compare(client, { notices, source }, state) {
  const { active, rates, ledger, conflicts } = state;
  stage = "notice-members";
  const { rowCount } = await client.query(
    `SELECT id FROM public.users WHERE id=ANY($1::uuid[])
      AND alumni_status NOT IN ('동문회 탈퇴자','사망')`,
    [[...notices.keys()]],
  );
  stage = "notice-compare";
  const missing = [];
  const extra = [...active.keys()].filter((id) => !notices.has(id)).sort();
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
    unexpectedTerms: extra.length,
  };
  for (const id of new Set([...source.keys(), ...ledger.keys()]))
    if (!isDeepStrictEqual(source.get(id), ledger.get(id))) differences.ledgerGroups++;
  for (const [id, { term, calculated }] of notices) {
    if (!active.has(id)) missing.push(term);
    else if (!isDeepStrictEqual(active.get(id), term)) differences.changedTerms++;
    const expected = calculate(term, rates, ledger.get(id) ?? totals());
    for (const [i, [key, actual]] of Object.entries(expected).entries())
      if (actual !== calculated[i]) differences[key]++;
  }
  return { missing, extra, differences, coverage: coverage(notices) };
}

function requireReconciled(comparison) {
  stage = "reconciliation";
  for (const [key, count] of Object.entries(comparison.differences)) checkCount(0, count, key);
  checkCount(0, comparison.missing.length, "missing");
}

function connection(production, write, evidence) {
  if (!production) return developmentClient({ write });
  const connectionString = evidence
    ? process.env.PROD_DUES_DATABASE_URL
    : process.env.PROD_DATABASE_READONLY_URL;
  requireMatch(
    connectionString &&
      process.env.REPL_ID === "dc5e5541-525b-4ad6-b914-2d2db70cb4a9" &&
      process.env.REPLIT_DEPLOYMENT !== "1",
    "workspace",
  );
  return new pg.Client({
    connectionString,
    application_name: "dues-notice",
    connectionTimeoutMillis: 15000,
    statement_timeout: 90000,
    options: write ? "-c lock_timeout=8s" : "-c default_transaction_read_only=on",
  });
}

async function transaction({ production, write, evidence }, work) {
  stage = production ? "production-connection" : "development-connection";
  const client = connection(production, write, evidence);
  try {
    await client.connect();
    await client.query(
      write
        ? "BEGIN ISOLATION LEVEL READ COMMITTED"
        : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    const {
      rows: [target],
    } = await client.query(
      "SELECT current_database() AS db, current_user AS actor, current_setting('transaction_read_only') AS ro, to_char(now() AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD') AS today",
    );
    requireMatch(
      target.db === (production ? "neondb" : "heliumdb") && target.ro === (write ? "off" : "on"),
      "target",
    );
    if (production) requireMatch(target.actor === (evidence ? "dgkma_dues" : "dgkma_read"), "role");
    if (write) {
      stage = "lock";
      await client.query("SELECT public.lock_dues_promotion()");
    }
    const output = await work(client, target.today);
    stage = "commit";
    await client.query("COMMIT");
    return output;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end().catch(() => {});
  }
}

const signature = ({ stored, rates, ledger, day, conflicts }) =>
  hash(
    JSON.stringify([
      day,
      conflicts,
      byId(stored).map(([, term]) => Object.entries(term).sort(([a], [b]) => a.localeCompare(b))),
      byId(rates),
      byId(ledger),
    ]),
  );

async function initialSource(snapshot) {
  return transaction({ production: false, write: false, evidence: true }, async (client) => {
    const state = await databaseState(client, cutoverDay, null, true);
    const result = await compare(client, snapshot, state);
    requireReconciled(result);
    checkCount(230, state.stored.size, "initial-history");
    checkCount(228, state.active.size, "initial-active");
    checkCount(230, at(state.stored, "2026-12-13").size, "before-end");
    checkCount(228, at(state.stored, "2026-12-14").size, "after-end");
    for (const t of state.stored.values()) {
      requireMatch(
        t.year === year &&
          t.valid_from === "2026-01-01" &&
          !t.withdrawn_on &&
          (state.active.has(t.member_id) || t.valid_until === "2026-12-13"),
        "initial-terms",
      );
    }
    return state;
  });
}

function changePlan(state, input, today) {
  const { member_id, action, effective_on: day, term } = input;
  requireMatch(
    Object.keys(input).every((k) =>
      ["member_id", "effective_on", "term", "action", "confirm"].includes(k),
    ) &&
      typeof member_id === "string" &&
      uuidPattern.test(member_id) &&
      member_id === member_id.toLowerCase() &&
      ["start", "end", "change"].includes(action) &&
      day === state.day &&
      day <= today,
    "request",
  );
  const current = state.active.get(member_id);
  requireMatch((action === "start") === !current, "existing-term");
  const next = new Map(state.stored);
  let close = null;
  if (current) {
    requireMatch(current.valid_from < day && !current.withdrawn_on, "period");
    const last = new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10);
    close = { ...current, valid_until: last };
    next.set(keyOf(close), close);
  }
  let insert = [];
  if (action !== "end") {
    requireMatch(state.rates.size > 0, "not-assessed");
    requireMatch(
      term &&
        Object.keys(term).sort().join(",") ===
          "annual_fixed_amount,basis,dues_category,monthly_amount,payment_method,source_ref",
      "fields",
    );
    const {
      dues_category,
      payment_method,
      annual_fixed_amount: fixed,
      monthly_amount: monthly,
      basis,
      source_ref,
    } = term;
    requireMatch(
      categories.includes(dues_category) &&
        ["일시납", "월납", "월납·외래교수회"].includes(payment_method) &&
        (fixed === null || positive(fixed)) &&
        (monthly === null || positive(monthly)) &&
        (payment_method === "일시납" || positive(monthly) || positive(fixed)) &&
        (basis === null || (typeof basis === "string" && basis.trim())) &&
        typeof source_ref === "string" &&
        source_ref.trim(),
      "term",
    );
    const row = {
      year: state.period,
      member_id,
      valid_from: day,
      valid_until: current?.valid_until ?? state.period + "-12-31",
      withdrawn_on: null,
      ...term,
    };
    for (const t of next.values())
      if (t.member_id === member_id)
        requireMatch(
          t.valid_until < day || (t.withdrawn_on && t.withdrawn_on <= day),
          "existing-period",
        );
    insert = [row];
    next.set(keyOf(row), row);
  } else requireMatch(term === undefined, "unexpected-term");
  return { close, insert, next };
}

async function save(client, { close, insert }) {
  if (close) {
    stage = "close-term";
    const result = await client.query(
      `UPDATE public.dues_notice_terms SET valid_until=$4::date
       WHERE year=$1 AND member_id=$2 AND valid_from=$3::date AND valid_until>$4::date AND withdrawn_on IS NULL`,
      [close.year, close.member_id, close.valid_from, close.valid_until],
    );
    checkCount(1, result.rowCount, "closed");
  }
  if (insert.length) {
    stage = "insert";
    const result = await client.query(
      `INSERT INTO public.dues_notice_terms (year,member_id,valid_from,valid_until,dues_category,payment_method,
          monthly_amount,annual_fixed_amount,basis,source_ref)
       SELECT year,member_id,valid_from,valid_until,dues_category,payment_method,
              monthly_amount,annual_fixed_amount,basis,source_ref
       FROM jsonb_populate_recordset(NULL::public.dues_notice_terms,$1::jsonb)`,
      [JSON.stringify(insert)],
    );
    checkCount(insert.length, result.rowCount, "inserted");
  }
}

const cutoverDay = "2026-12-25";
async function run(args) {
  const production = args[0] === "--production";
  if (production) args.shift();
  const [mode = "--summary", date, ...extra] = args;
  const cutover = ["--preview-import", "--apply-import", "--verify-import"].includes(mode);
  const change = ["--preview-change", "--apply-change"].includes(mode);
  const write = mode === "--apply-import" || mode === "--apply-change";
  const sheet = cutover || mode === "--verify";
  const evidence = change || sheet;
  requireMatch(
    !extra.length &&
      (cutover ? production : change || ["--verify", "--summary", "--as-of"].includes(mode)) &&
      (mode === "--as-of" ? isDay(date) : date === undefined),
    "arguments",
  );
  const input = change || write ? JSON.parse(readFileSync(0, "utf8")) : {};
  if (change) requireMatch(isDay(input.effective_on), "effective-day");
  if (write)
    requireMatch(
      typeof input.confirm === "string" && /^[a-f0-9]{64}$/.test(input.confirm),
      "confirmation",
    );
  const snapshot = sheet ? await readSheets() : null;
  const initial = cutover ? await initialSource(snapshot) : null;
  const report = await transaction({ production, write, evidence }, async (client, today) => {
    const day = cutover
      ? cutoverDay
      : sheet
        ? today > year + "-12-31"
          ? year + "-12-31"
          : today
        : change
          ? input.effective_on
          : (date ?? today);
    const cutoff = sheet ? null : day;
    const state = await databaseState(client, day, cutoff, evidence);
    const before = summary(state);
    checkCount(0, state.conflicts, "conflicting-payments");
    if (!evidence) return { db: before };
    if (mode === "--verify") {
      const result = await compare(client, snapshot, state);
      console.log(
        JSON.stringify({
          differences: result.differences,
          missing: result.missing.length,
          coverage: result.coverage,
        }),
      );
      requireReconciled(result);
      return { db: before };
    }
    let plan;
    if (initial) {
      const comparison = await compare(client, snapshot, initial);
      requireReconciled(comparison);
      const expected = { ...state, stored: initial.stored, active: initial.active };
      requireMatch(signature(expected) === signature(initial), "development-production-ledger");
      const { rowCount } = await client.query(
        "SELECT id FROM public.users WHERE id=ANY($1::uuid[]) AND alumni_status NOT IN ('동문회 탈퇴자','사망')",
        [[...initial.stored.values()].map((t) => t.member_id)],
      );
      checkCount(initial.stored.size, rowCount, "members");
      const {
        rows: [future],
      } = await client.query(
        "SELECT (SELECT count(year) FROM public.dues_rates WHERE year=2027) rates,(SELECT count(year) FROM public.dues_notice_terms WHERE year=2027) terms",
      );
      requireMatch(+future.rates === 0 && +future.terms === 0, "future-year");
      if (mode === "--verify-import") {
        requireMatch(signature(state) === signature(initial), "post-migration");
        return {
          db: before,
          coverage: comparison.coverage,
          differences: comparison.differences,
          exact: true,
        };
      }
      const {
        rows: [count],
      } = await client.query("SELECT count(year) n FROM public.dues_notice_terms");
      checkCount(0, +count.n, "empty-target");
      plan = { close: null, insert: [...initial.stored.values()], next: initial.stored };
    } else {
      plan = changePlan(state, input, today);
      const member = await client.query(
        "SELECT id FROM public.users WHERE id=$1 AND alumni_status NOT IN ('동문회 탈퇴자','사망')",
        [input.member_id],
      );
      checkCount(1, member.rowCount, "member");
    }
    const after = { ...state, stored: plan.next, active: at(plan.next, day) };
    const result = summary(after);
    const digest = signature(after);
    const confirm = hash(JSON.stringify([production, signature(state), digest]));
    if (!write)
      return {
        before,
        after: result,
        insert: plan.insert.length,
        close: Number(Boolean(plan.close)),
        confirm,
      };
    requireMatch(confirm === input.confirm, "stale-preview");
    await save(client, plan);
    const actual = await databaseState(client, day, cutoff, true);
    requireMatch(signature(actual) === digest, "before-commit");
    return { digest, day, cutoff, db: result };
  });
  if (write) {
    await transaction({ production, write: false, evidence: true }, async (client) => {
      const check = await databaseState(client, report.day, report.cutoff, true);
      requireMatch(signature(check) === report.digest, "fresh-connection");
    });
    delete report.digest;
    report.verified = true;
  }
  return { mode, production, ...report };
}

try {
  console.log(JSON.stringify(await run(process.argv.slice(2))));
} catch (error) {
  // Keep identifiers, raw evidence, SQL parameters and provider responses out of diagnostics.
  const reason =
    error instanceof CheckError
      ? { reason: error.message, expected: error.expected, actual: error.actual }
      : { code: /^[0-9A-Z_]{3,30}$/.test(String(error.code ?? "")) ? error.code : "unavailable" };
  console.error(JSON.stringify({ ok: false, stage, ...reason }));
  process.exitCode = 1;
}
