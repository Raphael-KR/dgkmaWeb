import { accountingCore } from "./lib/accounting-core.mjs";
import { codex } from "./lib/automation-codex.mjs";
import { spawnSync } from "node:child_process";
import { mkdir, readdir, rmdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  day,
  timestamp,
  won,
} from "../.agents/skills/dgkma-bank-ledger/scripts/ibk-transactions.mjs";
import { keyOf, ledgerEntries } from "../.agents/skills/dgkma-bank-ledger/scripts/compare-ibk.mjs";
import { publishLedgerRecord, verifyDailyProof } from "./ibk-daily-ledger.mjs";
import { digest, home, readJson, writeJson } from "./lib/rights-onboarding-files.mjs";
import {
  accountingPage as pageId,
  fetchAccountingChecklist,
  fetchAccountingSources,
  fetchReviewBooks,
} from "./lib/ledger-review-notion.mjs";
import { reconcileOpenCategories } from "./lib/ledger-classification.mjs";
import { assessEvidence, evidenceCases } from "./lib/ledger-evidence.mjs";

const dates = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" });
const bankDir = join(home, "ibk-daily");
const reviewDir = join(home, "general-ledger-review");
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

async function list(path) {
  try {
    return await readdir(path);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function marker(path) {
  try {
    await mkdir(path, { mode: 0o700 });
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  }
}

export function emptyVerifiedRange(window, checked) {
  return (
    checked.status === "verified" &&
    checked.newTransactions === 0 &&
    checked.bankAdded === 0 &&
    checked.annualAdded === 0 &&
    checked.unclassified === 0 &&
    window.newCount === 0 &&
    keyOf(window.from) === keyOf(window.to)
  );
}

async function verifiedWindow(date, now) {
  const job = await readJson(join(bankDir, day(date) + ".json"));
  requireValue(
    job?.schema === "dgkma.ibk-daily/1" &&
      job.date === date &&
      uuid.test(job.requestId) &&
      dates.format(new Date(job.startedAt)) === date,
    "invalid_review_job",
  );
  const path = join(bankDir, job.requestId);
  let proof;
  try {
    proof = await readJson(path + ".receipt.json");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  const window = await readJson(path + ".window.json");
  const verifiedAt = new Date(window.queriedAt);
  requireValue(verifiedAt <= now, "future_ledger_receipt");
  // A missed day keeps its original KST verification date.
  const checked = await verifyDailyProof(
    job,
    window,
    proof,
    date === dates.format(now) ? now : verifiedAt,
  );
  return {
    date,
    requestId: job.requestId,
    hash: digest([job.requestId, window, proof]),
    from: window.from,
    to: window.to,
    newCount: window.newCount,
    unclassifiedRows: proof.unclassifiedRows,
    unclassifiedLocations:
      proof.unclassifiedLocations ??
      (window.from.at.slice(0, 4) === window.to.at.slice(0, 4)
        ? proof.unclassifiedRows.map((row) => ({ year: Number(window.to.at.slice(0, 4)), row }))
        : null),
    empty: emptyVerifiedRange(window, checked),
  };
}

async function status(now) {
  const today = dates.format(now);
  const [bank, review] = await Promise.all([list(bankDir), list(reviewDir)]);
  const markers = new Set(review);
  const completed = new Map(
    review
      .filter((n) => /^\d{4}-\d{2}-\d{2}\.[0-9a-f]{64}\.reviewed$/.test(n))
      .map((n) => [n.slice(0, 10), n.split(".")[1]]),
  );
  const ready = [];
  let banking = "not_started";
  for (const name of bank.filter((n) => /^\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort()) {
    const date = name.slice(0, 10);
    if (date > today) continue;
    // Only completed, immutable daily receipts can have a review marker.
    if (date < today && completed.has(date)) continue;
    const item = await verifiedWindow(date, now);
    if (date === today) banking = item ? "verified" : "pending";
    if (!item) continue;
    if (completed.has(date)) {
      requireValue(completed.get(date) === item.hash, "review_proof_changed");
    } else {
      ready.push(item);
    }
  }
  const reserved = markers.has(today + ".question");
  const asked = reserved && (await list(join(reviewDir, today + ".question"))).includes("asked");
  return {
    date: today,
    banking,
    question: asked ? "asked" : reserved ? "reserved" : "none",
    windows: ready,
  };
}

function transactionYears(window) {
  const start = Number(window.from.at.slice(0, 4));
  const end = Number(window.to.at.slice(0, 4));
  requireValue(start <= end && start >= 2000 && end < 2100, "invalid_ledger_years");
  return Array.from({ length: end - start + 1 }, (_, index) => start + index);
}

function transactionRows(block, kind, window, year) {
  requireValue(
    Number.isSafeInteger(block?.firstRow) && block.firstRow > 0 && Array.isArray(block.values),
    "invalid_sheet_range",
  );
  const from = window.from.at.slice(0, 10);
  const to = window.to.at.slice(0, 10);
  const carry =
    kind === "annual" &&
    block.firstRow === 4 &&
    [1, 4, 5].some((i) =>
      /^(전기)?이월(금)?$/.test(String(block.values[0]?.[i]).replace(/\s/g, "")),
    );
  const { found, issues } = ledgerEntries(
    carry ? { firstRow: 5, values: block.values.slice(1) } : block,
    kind,
    year && from < year + "-01-01" ? year + "-01-01" : from,
    year && to > year + "-12-31" ? year + "-12-31" : to,
  );
  requireValue(!issues.length, "ledger_row_needs_review");
  return found;
}

function interval(found, window) {
  const indices = (point) => found.flatMap((r, i) => (keyOf(r) === keyOf(point) ? [i] : []));
  const start = indices(window.from),
    end = indices(window.to);
  requireValue(
    start.length === 1 && end.length === 1 && end[0] - start[0] === window.newCount,
    "verified_window_not_found_once",
  );
  return found.slice(start[0] + 1, end[0] + 1);
}

// Return every new row, including already classified expenses and split details.
// A cancellation label only flags a review; it never confirms a matching payment.
export function reviewRows(window, bank, source) {
  const years = transactionYears(window);
  const books = Array.isArray(source) ? source : [{ ...source, year: source?.year ?? years[0] }];
  requireValue(books.length === years.length, "annual_tabs_missing");
  // Keep each tab's actual row numbers. A split can only continue on its own tab.
  const movements = books.flatMap((book, index) => {
    const year = years[index];
    requireValue(Number(book.year) === year, "annual_tab_year_mismatch");
    const block = book.annual ?? book;
    return transactionRows(block, "annual", window, year).map((entry) => ({
      ...entry,
      year,
      block,
    }));
  });
  const raw = interval(transactionRows(bank, "bank", window), window);
  const records = interval(movements, window);
  return records.map((tx, i) => {
    requireValue(keyOf(tx) === keyOf(raw[i]), "ledger_row_mismatch");
    const annual = tx.block;
    const index = tx.row - annual.firstRow;
    const rows = [index],
      parent = annual.values[index];
    const split = parent[1] === "분개" || parent[5] === "분개";
    if (split) {
      for (let k = index + 1; k < annual.values.length; k++) {
        const row = annual.values[k];
        if (String(row[3] ?? "").trim() || timestamp(row[0]) !== tx.at) break;
        rows.push(k);
      }
    }
    return {
      bankRow: raw[i].row,
      year: tx.year,
      row: tx.row,
      at: tx.at,
      amount: tx.amount,
      balance: tx.balance,
      description: raw[i].description ?? "",
      bankMemo: raw[i].bankMemo ?? "",
      splitSumMismatch:
        split &&
        (rows.length === 1 ||
          rows.slice(1).reduce((sum, k) => sum + won(annual.values[k][2]), 0) !== tx.amount),
      entries: rows.map((k) => {
        const cells = annual.values[k];
        return {
          year: tx.year,
          row: annual.firstRow + k,
          amount: cells[2],
          content: cells[4] ?? "",
          category: cells[5] ?? "",
          memo: cells[6] ?? "",
        };
      }),
    };
  });
}

export async function questionMarker(dir, command, date, count, now = new Date()) {
  const action = accountingCore("question", {
    command,
    date: day(date),
    today: dates.format(now),
    count: Number.isSafeInteger(count) ? count : null,
  });
  const reservation = join(dir, date + ".question");
  if (action === "claim") {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    return { status: (await marker(reservation)) ? "claimed" : "already_reserved" };
  }
  // A missing reservation gives ENOENT. Do not acknowledge a question that was never claimed.
  await marker(join(reservation, "asked"));
  return { status: "asked" };
}

async function inputJson() {
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) data += chunk;
  return JSON.parse(data);
}

const resultPath = (date) => join(reviewDir, date + ".result.v2.json");

async function getResult(date, now, allowOldQuestion = false) {
  requireValue(day(date) === dates.format(now), "review_date_mismatch");
  let saved;
  try {
    saved = await readJson(resultPath(date));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    if (!allowOldQuestion) return null;
    try {
      saved = await readJson(join(reviewDir, date + ".result.json"));
    } catch (oldError) {
      if (oldError.code === "ENOENT") return null;
      throw oldError;
    }
  }
  const window = await verifiedWindow(date, now);
  requireValue(
    window &&
      saved.hash === window.hash &&
      saved.requestId === window.requestId &&
      saved.pageId === pageId &&
      (allowOldQuestion ||
        (Number.isSafeInteger(saved.open) &&
          saved.open >= saved.rows?.length &&
          Number.isSafeInteger(saved.unclassified) &&
          saved.unclassified >= 0 &&
          saved.unclassified <= saved.open)) &&
      validRows(saved.rows),
    "review_result_mismatch",
  );
  return saved;
}

function validRows(rows) {
  return (
    Array.isArray(rows) &&
    rows.every((row) => typeof row === "string" && /^20\d{2}![1-9]\d{0,6}$/.test(row)) &&
    new Set(rows).size === rows.length
  );
}

// Read the Notion connector's fetched page locally. Persist row references only.
export function inspectChecklist(page) {
  requireValue(
    String(page?.id).replaceAll("-", "") === pageId &&
      typeof page.text === "string" &&
      [page, page.metadata].every(
        (part) =>
          !part?.truncated &&
          !part?.has_more &&
          !(part?.unknown_block_count > 0) &&
          !part?.unknown_block_ids?.length,
      ),
    "notion_page_incomplete",
  );
  const title = "일반회계 미결 거래",
    rows = [],
    cases = new Map();
  let heading = "",
    found = false,
    open = 0;
  for (const line of page.text.split("\n")) {
    const section = line.match(/^##\s+(.+?)\s*$/);
    if (section) {
      heading = section[1];
      if (heading === title) found = true;
      continue;
    }
    if (heading !== title || !/^\s*-\s+\[ \](?:\s|$)/.test(line)) continue;
    open++;
    const question = line.includes("사무국 확인");
    requireValue(question || line.includes("자료 확인 중"), "unreviewed_notion_item");
    // The first linked annual row is the case; later links can be refund candidates.
    const [, date, cash] = line
      .replaceAll("\\|", "|")
      .split("|")
      .map((s) => s.trim());
    const first = line.match(
      /\[([^\]]+)\]\((https:\/\/docs\.google\.com\/spreadsheets\/d\/1aStEZeCSHIUqS4W81umlW8B3pMCJpx-u5Oe_IHcD49k\/edit[^\s<>)"]*)\)/,
    );
    const row = first?.[1].match(/^(20\d{2})(?:년(?:도)?)?\s*장부\s*([1-9]\d{0,6})\s*행$/);
    requireValue(row, "notion_row_reference_missing");
    const url = new URL(first[2].replaceAll("\\", "").replaceAll("&amp;", "&"));
    const params = new URLSearchParams(url.hash.slice(1));
    const range = params.get("range") ?? url.searchParams.get("range");
    const gid = params.get("gid") ?? url.searchParams.get("gid");
    requireValue(
      /^\$?[A-Z]+\$?(\d+)/.exec(range)?.[1] === row[2] && /^\d+$/.test(gid),
      "notion_row_reference_missing",
    );
    const ref = row[1] + "!" + row[2];
    requireValue(!cases.has(ref), "checklist_missing_or_duplicated");
    const money = /^(입금|출금|수입|지출)\s*([+-]?[\d,]+)\s*원$/.exec(cash);
    cases.set(ref, {
      sheetId: Number(gid),
      at: timestamp(date),
      amount: money
        ? (["출금", "지출"].includes(money[1]) ? -1 : 1) *
          Math.abs(Number(money[2].replaceAll(",", "")))
        : null,
    });
    if (question) rows.push(ref);
  }
  requireValue(found && validRows(rows), "checklist_missing_or_duplicated");
  return { open, rows: rows.toSorted(), cases };
}

export function questionsFromNotion(page) {
  return inspectChecklist(page).rows;
}

function completeChecklist(page) {
  requireValue(
    /<content>[\s\S]*<\/content>/.test(page.text) &&
      !/<(?:unknown|truncated)(?:[-_\s>])/i.test(page.text),
    "notion_page_incomplete",
  );
  return inspectChecklist(page);
}

export async function liveChecklist() {
  return completeChecklist(await fetchAccountingChecklist());
}

// Rebuild only the classification for this exact receipt. Older, delayed
// reviews have a hash-bound directory but no separate result file for that day.
async function recheckWindow({ hash, scope }, { bank, books }, cases, markers) {
  const date = dates.format(new Date(scope.queriedAt));
  if (!markers.has(date + ".json")) return null;
  const window = await verifiedWindow(date, new Date());
  if (!window || !markers.has(date + "." + window.hash + ".reviewed")) return null;
  const proof = await readJson(join(bankDir, window.requestId + ".receipt.json"));
  if (proof.planHash !== hash) return null;
  if (markers.has(date + ".result.v2.json")) {
    const saved = await readJson(resultPath(date));
    requireValue(
      saved.hash === window.hash &&
        saved.requestId === window.requestId &&
        saved.pageId === pageId &&
        validRows(saved.rows),
      "review_result_mismatch",
    );
  }
  const tabs = transactionYears(scope).map((year) => books.get(year));
  const movements = reviewRows(window, bank, tabs);
  let balance = window.from.balance;
  const entries = [],
    resolved = new Set();
  for (const tx of movements) {
    balance += tx.amount;
    requireValue(balance === tx.balance && !tx.splitSumMismatch, "ledger_balance_mismatch");
    if (tx.amount <= 0) continue;
    const book = books.get(tx.year);
    const held = scope.unclassified.filter(
      (h) =>
        (h.year === tx.year || (h.year == null && tabs.length === 1)) &&
        tx.entries.some((item) => item.row === h.row),
    );
    if (held.length && tx.entries.some((item) => cases.has(tx.year + "!" + item.row))) return null;
    for (const item of held) {
      const line = tx.entries.find((e) => e.row === item.row);
      requireValue(item.amount === won(line.amount), "held_amount_mismatch");
      resolved.add(item);
    }
    const prior = scope.entries.find((e) => e.row === tx.row && e.at === tx.at);
    const details = tx.entries.length > 1 ? tx.entries.slice(1) : tx.entries;
    const feeRows = [];
    for (const item of details) {
      const category = String(item.category).trim();
      const cells = book.values[item.row - book.firstRow];
      if (!category || !["", "기업", "기업은행"].includes(String(cells[7] ?? "").trim()))
        return null;
      if (category === "회비수입") {
        if (!cells[12] || !/^20\d\d년도 회비$/.test(item.memo)) return null;
        if (
          !prior?.feeRows.includes(item.row) &&
          !held.some((h) => h.row === tx.row || h.row === item.row)
        )
          return null;
        feeRows.push(item.row);
      } else if (cells[12] || /년도\s*회비/.test(item.memo)) return null;
    }
    if (feeRows.length) {
      const { row, bankRow, at, amount, balance } = tx;
      entries.push({ row, bankRow, at, amount, balance, feeRows });
    }
  }
  if (resolved.size !== scope.unclassified.length) return null;
  // Previously verified payment coordinates must survive a classification correction.
  for (const prior of scope.entries)
    requireValue(
      entries.some(
        (e) =>
          e.row === prior.row &&
          e.bankRow === prior.bankRow &&
          e.at === prior.at &&
          e.amount === prior.amount &&
          e.balance === prior.balance &&
          prior.feeRows.every((r) => e.feeRows.includes(r)),
      ),
      "prior_allocation_changed",
    );
  return { hash, scope: { ...scope, entries, unclassified: [] } };
}

export async function recheckClassifications(candidates) {
  if (!candidates.length) return [];
  const years = new Set(candidates.flatMap(({ scope }) => transactionYears(scope)));
  const sources = await fetchReviewBooks(years);
  const { cases } = await liveChecklist();
  const markers = new Set([...(await list(bankDir)), ...(await list(reviewDir))]);
  return Promise.allSettled(candidates.map((c) => recheckWindow(c, sources, cases, markers)));
}

export async function liveCoverage(date, window) {
  const year = Number(day(date).slice(0, 4));
  if (!window && (await list(bankDir)).includes(date + ".json")) {
    window = await verifiedWindow(date, new Date());
  }
  // On a zero-activity January day the verified endpoint may still be in December.
  const years = new Set(window ? transactionYears(window) : []);
  years.add(year);
  const sources = [];
  for (const y of years) sources.push({ year: y, ...(await fetchAccountingSources(String(y))) });
  // The checklist spans all years. Count it once and match each tab by year and sheet ID.
  const checklist = completeChecklist(sources.at(-1).page);
  const combined = {
    open: checklist.open,
    questions: checklist.rows,
    unclassified: 0,
    untrackedRows: [],
    totalCount: 0,
    totalAmount: 0,
    annualTotals: [],
  };
  for (const { year: ledgerYear, audit, sheetId } of sources) {
    const result = reconcileOpenCategories(ledgerYear, sheetId, audit, checklist);
    combined.unclassified += result.unclassified;
    combined.annualTotals.push({
      year: ledgerYear,
      count: result.totalCount,
      amount: result.totalAmount,
    });
    if (ledgerYear === year) {
      combined.totalCount = result.totalCount;
      combined.totalAmount = result.totalAmount;
    }
    combined.untrackedRows.push(
      ...result.untrackedRows.map((item) => ({ ...item, year: ledgerYear, sheetId })),
    );
  }
  return combined;
}

function sameCoverage(saved, coverage) {
  return (
    !coverage.untrackedRows.length &&
    coverage.open === saved.open &&
    coverage.unclassified === saved.unclassified &&
    digest(coverage.questions) === digest(saved.rows)
  );
}

// Called while holding the same review lock as the evidence worker. Replays only read.
async function screen(date, requestId, now, preview) {
  requireValue(day(date) === dates.format(now), "review_date_mismatch");
  const today = await verifiedWindow(date, now);
  requireValue(today?.requestId === requestId, "verified_receipt_required");
  const prior = await getResult(date, now);
  const { windows } = await status(now);
  if ((!today.empty && !prior) || windows.some((w) => !w.empty))
    return { status: "needs_evidence" };
  let coverage;
  try {
    coverage = await liveCoverage(date, today);
  } catch (error) {
    if (
      [
        "unreviewed_notion_item",
        "notion_row_reference_missing",
        "checklist_missing_or_duplicated",
      ].includes(error.message)
    ) {
      return { status: "needs_evidence" };
    }
    throw error;
  }
  if (prior && !preview && !windows.length && sameCoverage(prior, coverage))
    return { status: "checked", open: prior.open, remaining: prior.rows.length };
  if (coverage.open || coverage.unclassified)
    return {
      status: "needs_evidence",
      open: coverage.open,
      unclassified: coverage.unclassified,
      untracked: coverage.untrackedRows.length,
    };
  if (preview) return { status: "no_review_work", open: 0, unclassified: 0 };
  // Provider I/O can cross midnight. Never publish yesterday's result in today's run.
  requireValue(date === dates.format(new Date()), "review_date_mismatch");
  await mkdir(reviewDir, { recursive: true, mode: 0o700 });
  for (const w of windows) await marker(join(reviewDir, w.date + "." + w.hash + ".reviewed"));
  return finishReview(date, requestId, coverage, new Date());
}

async function finishReview(date, requestId, coverage, now) {
  requireValue(day(date) === dates.format(now), "review_date_mismatch");
  requireValue(!coverage.untrackedRows.length, "unclassified_not_on_checklist");
  const window = await verifiedWindow(date, now);
  requireValue(window && window.requestId === requestId, "verified_receipt_required");
  requireValue(!(await status(now)).windows.length, "review_windows_remaining");
  const { questions: rows, open, unclassified } = coverage;
  const result = { hash: window.hash, requestId, pageId, rows, open, unclassified };
  await mkdir(reviewDir, { recursive: true, mode: 0o700 });
  if (!(await publishLedgerRecord(resultPath(date), result))) {
    const prior = await getResult(date, now);
    requireValue(prior && prior.hash === window.hash, "review_result_conflict");
    if (digest(prior) !== digest(result)) {
      // Keep the previous case list when a same-day correction changes the review.
      await publishLedgerRecord(
        join(reviewDir, date + "." + digest(prior) + ".review.json"),
        prior,
      );
      await writeJson(resultPath(date), result);
    }
  }
  return { status: "checked", remaining: rows.length, open, unclassified };
}

// The accounting worker holds the review lock. Identical evidence reuses its decision even
// if a new worker resumes; an interrupted paid call is not implicitly repeated.
async function assessOpenEvidence(date, requestId, now) {
  requireValue(day(date) === dates.format(now), "review_date_mismatch");
  const window = await verifiedWindow(date, now);
  requireValue(window?.requestId === requestId, "verified_receipt_required");
  const input = await inputJson();
  requireValue(input?.deidentified === true, "anonymized_evidence_required");
  const cases = evidenceCases(input.cases).sort((a, b) => a.id.localeCompare(b.id, "en"));
  const key = digest(["ledger-evidence/1", window.hash, cases]);
  const folder = join(reviewDir, requestId + ".assessments");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const record = join(folder, key + ".json");
  async function previous() {
    try {
      return await readJson(record);
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }
  const saved = await previous();
  if (saved) return saved;
  if (!(await marker(join(folder, key + ".reserved")))) {
    const ready = await previous();
    requireValue(ready, "assessment_outcome_unconfirmed");
    return ready;
  }
  const result = assessEvidence(cases);
  requireValue(await publishLedgerRecord(record, result), "assessment_record_conflict");
  return result;
}

async function assessmentUsage(requestId) {
  const folder = join(reviewDir, requestId + ".assessments");
  const names = await list(folder);
  if (!names.length) return undefined;
  const totals = {
    deterministic: 0,
    completedTurns: 0,
    uncachedInput: 0,
    cachedInput: 0,
    output: 0,
    durationMs: 0,
    unconfirmed: 0,
  };
  for (const name of names.filter((s) => /^[a-f0-9]{64}\.reserved$/.test(s))) {
    const file = name.replace(/\.reserved$/, ".json");
    if (!names.includes(file)) {
      totals.unconfirmed++;
      continue;
    }
    const { metrics } = await readJson(join(folder, file));
    for (const key of [
      "deterministic",
      "completedTurns",
      "uncachedInput",
      "cachedInput",
      "output",
      "durationMs",
    ]) {
      requireValue(
        Number.isSafeInteger(metrics?.[key]) && metrics[key] >= 0,
        "invalid_assessment_metrics",
      );
      totals[key] += metrics[key];
    }
  }
  return totals;
}

export async function queueAccountingMessage(message, expectedThread) {
  let config;
  try {
    config = await readJson(join(reviewDir, "relay-config.json"));
  } catch (error) {
    return { error: { code: "relay_config_unreadable" }, configError: error.code ?? error.name };
  }
  const accountingThread = config?.accountingThreadId;
  if (
    typeof accountingThread !== "string" ||
    (expectedThread !== undefined && accountingThread.toLowerCase() !== expectedThread) ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(accountingThread)
  ) {
    return { error: { code: "invalid_relay_config" } };
  }
  return spawnSync(
    codex,
    ["queue", "--thread", accountingThread, "--resume", "--message", message],
    {
      cwd: resolve(home, "../.."),
      encoding: "utf8",
      timeout: 30000,
      killSignal: "SIGKILL",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
}

function queueReview(date) {
  return queueAccountingMessage(
    `동국한의동문회 자동화 앱의 ${date} 일반회계 미결 확인입니다. 이 대화에서 docs/runbooks/ledger-review.md의 전달 절차를 진행하세요. 오늘 날짜와 ` +
      `node scripts/general-ledger-review.mjs delivery ${date} 결과를 확인하고 해당 노션 체크박스와 이미 받은 답을 대조하세요. 오늘 남은 질문이 있고 claim을 확보한 경우에만 한 번 묻고 접수 후 asked로 기록하세요. 지난 날짜 요청이나 중복 요청은 새 질문으로 보내지 마세요.`,
  );
}

export function accountingQueueStatus(response) {
  if (
    ["ENOENT", "EACCES", "relay_config_unreadable", "invalid_relay_config"].includes(
      response?.error?.code,
    ) &&
    !response?.pid
  )
    return "queue_unavailable";
  if (response?.status !== 0) return "delivery_unconfirmed";
  const output = [response.stdout, response.stderr].join("\n");
  return /(?:warn|fail|unable|could not|cannot).*resum|resum[^\n]*(?:fail|unavailable)/i.test(
    output,
  )
    ? "resume_pending"
    : "queued";
}

export async function relayQuestion(dir, date, remaining, queue = queueReview) {
  if (!remaining) return { status: "no_questions", remaining: 0 };
  if ((await list(join(dir, date + ".question"))).includes("asked"))
    return { status: "asked", remaining };
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const reservation = join(dir, date + ".relay");
  if (!(await marker(reservation))) {
    const [previous] = await list(reservation);
    return {
      status: ["queued", "resume_pending"].includes(previous) ? previous : "delivery_unconfirmed",
      remaining,
    };
  }
  const response = await queue(date);
  const state = accountingQueueStatus(response);
  if (state === "queue_unavailable") {
    await rmdir(reservation); // The process could not start and never reached the queue.
    return { status: state, remaining, reason: response.configError ?? response.error.code };
  }
  await marker(join(reservation, state));
  return { status: state, remaining };
}

async function run([command, date, arg], now) {
  if (command === "status") return status(now);
  if (command === "coverage") return liveCoverage(date);
  if (command === "assess") return assessOpenEvidence(date, arg, now);
  if (command === "screen" || command === "screen-preview")
    return screen(date, arg, now, command === "screen-preview");
  if (["current", "result", "relay", "delivery", "claim", "asked"].includes(command)) {
    const saved = await getResult(date, now, ["delivery", "claim", "asked"].includes(command));
    if (command === "result" || command === "current") {
      if (!saved) return { status: "pending" };
      requireValue(saved.requestId === arg, "review_request_mismatch");
      if (command === "current") {
        const coverage = await liveCoverage(date);
        if (!sameCoverage(saved, coverage)) {
          return { status: "pending" };
        }
      }
      const question = join(reviewDir, date + ".question");
      const files = await list(question);
      const asked = files.includes("asked");
      let deferred = 0;
      if (asked && saved.rows.length) {
        const legacy = join(reviewDir, date + ".result.json");
        const addressed = files.includes("rows.json")
          ? await readJson(join(question, "rows.json"))
          : (await list(reviewDir)).includes(date + ".result.json")
            ? (await readJson(legacy)).rows
            : [];
        deferred = saved.rows.filter((r) => !addressed.includes(r)).length;
      }
      return {
        status: "checked",
        remaining: saved.rows.length,
        open: saved.open,
        unclassified: saved.unclassified,
        asked,
        deferred,
        assessmentUsage: await assessmentUsage(arg),
      };
    }
    if (command === "relay") {
      requireValue(saved && saved.requestId === arg, "review_request_mismatch");
      // A slow queue can outlive the open question. Keep the historical result
      // intact and avoid another delivery if the live checklist has since closed.
      if (
        saved.rows.length &&
        (await list(reviewDir)).includes(date + ".relay") &&
        !(await list(join(reviewDir, date + ".question"))).includes("asked")
      ) {
        const current = await liveCoverage(date);
        if (current.untrackedRows.length)
          return { status: "review_pending", reason: "unclassified_not_on_checklist" };
        if (!current.questions.length)
          return {
            status: current.open ? "awaiting_evidence" : "no_questions",
            remaining: 0,
            open: current.open,
            unclassified: current.unclassified,
          };
      }
      return relayQuestion(reviewDir, date, saved.rows.length);
    }
    requireValue(saved && saved.rows.length > 0, "no_questions_to_deliver");
    if (command === "delivery") return { date, rows: saved.rows, pageId };
    if (command === "claim") {
      requireValue(Number(arg) <= saved.rows.length, "question_count_mismatch");
      const claim = await questionMarker(reviewDir, command, date, Number(arg), now);
      if (claim.status === "claimed" && Number(arg) === saved.rows.length)
        await publishLedgerRecord(join(reviewDir, date + ".question", "rows.json"), saved.rows);
      return claim;
    }
    return questionMarker(reviewDir, command, date, Number(arg), now);
  }
  if (command === "finish") {
    const coverage = await liveCoverage(date);
    return finishReview(date, arg, coverage, new Date());
  }
  requireValue(command === "rows" || command === "reviewed", "unknown_action");
  const window = await verifiedWindow(date, now);
  requireValue(window && window.hash === arg, "verified_receipt_required");
  if (command === "rows") {
    const { bank, annual, annualBooks } = await inputJson();
    return reviewRows(window, bank, annualBooks ?? annual);
  }
  // Do not discard an earlier year's scope when its review was delayed to a new year.
  if (
    date.slice(0, 4) !== dates.format(now).slice(0, 4) ||
    window.from.at.slice(0, 4) !== date.slice(0, 4)
  ) {
    const coverage = await liveCoverage(date, window);
    requireValue(!coverage.untrackedRows.length, "unclassified_not_on_checklist");
  }
  await mkdir(reviewDir, { recursive: true, mode: 0o700 });
  await marker(join(reviewDir, date + "." + arg + ".reviewed"));
  return { status: "reviewed" };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2), new Date())
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => {
      const code = /^[a-z_]+$/.test(error.message) ? error.message : error.code;
      console.error(JSON.stringify({ status: "failed", reason: code || "ledger_review_error" }));
      process.exitCode = 1;
    });
}
