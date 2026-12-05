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
import { digest, home, readJson } from "./lib/rights-onboarding-files.mjs";

const dates = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" });
const bankDir = join(home, "ibk-daily");
const reviewDir = join(home, "general-ledger-review");
const pageId = "41e2225d9c4d81c09c9accbf9c91f965";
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
  await verifyDailyProof(job, window, proof, date === dates.format(now) ? now : verifiedAt);
  return {
    date,
    requestId: job.requestId,
    hash: digest([job.requestId, window, proof]),
    from: window.from,
    to: window.to,
    newCount: window.newCount,
    unclassifiedRows: proof.unclassifiedRows,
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

function interval(block, kind, window) {
  requireValue(
    Number.isSafeInteger(block?.firstRow) && block.firstRow > 0 && Array.isArray(block.values),
    "invalid_sheet_range",
  );
  const { found, issues } = ledgerEntries(
    block,
    kind,
    window.from.at.slice(0, 10),
    window.to.at.slice(0, 10),
  );
  requireValue(!issues.length, "ledger_row_needs_review");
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
export function reviewRows(window, bank, annual) {
  const raw = interval(bank, "bank", window),
    records = interval(annual, "annual", window);
  return records.map((tx, i) => {
    requireValue(keyOf(tx) === keyOf(raw[i]), "ledger_row_mismatch");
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
  requireValue(day(date) === dates.format(now), "question_date_mismatch");
  const reservation = join(dir, date + ".question");
  if (command === "claim") {
    requireValue(Number.isSafeInteger(count) && count > 0, "empty_question");
    await mkdir(dir, { recursive: true, mode: 0o700 });
    return { status: (await marker(reservation)) ? "claimed" : "already_reserved" };
  }
  requireValue(command === "asked", "unknown_question_action");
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

const resultPath = (date) => join(reviewDir, date + ".result.json");

async function getResult(date, now) {
  requireValue(day(date) === dates.format(now), "review_date_mismatch");
  let saved;
  try {
    saved = await readJson(resultPath(date));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  const window = await verifiedWindow(date, now);
  requireValue(
    window &&
      saved.hash === window.hash &&
      saved.requestId === window.requestId &&
      saved.pageId === pageId &&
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
export function questionsFromNotion(page) {
  requireValue(
    String(page?.id).replaceAll("-", "") === pageId &&
      typeof page.text === "string" &&
      !page.truncated &&
      !page.has_more &&
      !(page.unknown_block_count > 0),
    "notion_page_incomplete",
  );
  const title = "일반회계 미결 거래",
    rows = [];
  let heading = "",
    found = false;
  for (const line of page.text.split("\n")) {
    const section = line.match(/^##\s+(.+?)\s*$/);
    if (section) {
      heading = section[1];
      if (heading === title) found = true;
      continue;
    }
    if (!/^\s*-\s+\[ \]\s/.test(line) || heading.includes("특별회계")) continue;
    if (!line.includes("사무국 확인")) {
      if (heading === title) requireValue(line.includes("자료 확인 중"), "unreviewed_notion_item");
      continue;
    }
    // The first linked annual row is the case; later links can be refund candidates.
    const row = line.match(/(20\d{2})(?:년(?:도)?)?\s*장부\s*([1-9]\d{0,6})\s*행/);
    const urls =
      line.match(
        /https:\/\/docs\.google\.com\/spreadsheets\/d\/1aStEZeCSHIUqS4W81umlW8B3pMCJpx-u5Oe_IHcD49k\/edit[^\s<>)"]*/g,
      ) ?? [];
    const linksRow =
      row &&
      urls.some((raw) => {
        const url = new URL(raw.replaceAll("\\", "").replaceAll("&amp;", "&"));
        const range =
          new URLSearchParams(url.hash.slice(1)).get("range") ?? url.searchParams.get("range");
        return /^\$?[A-Z]+\$?(\d+)/.exec(range)?.[1] === row[2];
      });
    requireValue(linksRow, "notion_row_reference_missing");
    rows.push(row[1] + "!" + row[2]);
  }
  requireValue(found && validRows(rows), "checklist_missing_or_duplicated");
  return rows.toSorted();
}

async function queueReview(date) {
  let config;
  try {
    config = await readJson(join(reviewDir, "relay-config.json"));
  } catch (error) {
    return { error: { code: "relay_config_unreadable" }, configError: error.code ?? error.name };
  }
  const accountingThread = config?.accountingThreadId;
  if (
    typeof accountingThread !== "string" ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(accountingThread)
  ) {
    return { error: { code: "invalid_relay_config" } };
  }
  // Leave financial details in the existing accounting records, out of argv and logs.
  const message =
    `동국한의동문회 자동화 앱의 ${date} 일반회계 미결 확인입니다. 이 대화에서 docs/runbooks/ledger-review.md의 전달 절차를 진행하세요. 오늘 날짜와 ` +
    `node scripts/general-ledger-review.mjs delivery ${date} 결과를 확인하고 해당 노션 체크박스와 이미 받은 답을 대조하세요. 오늘 남은 질문이 있고 claim을 확보한 경우에만 한 번 묻고 접수 후 asked로 기록하세요. 지난 날짜 요청이나 중복 요청은 새 질문으로 보내지 마세요.`;
  return spawnSync(
    "/opt/homebrew/bin/codex",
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
  const failure = response?.error?.code;
  if (
    ["ENOENT", "EACCES", "relay_config_unreadable", "invalid_relay_config"].includes(failure) &&
    !response.pid
  ) {
    await rmdir(reservation); // The process could not start and never reached the queue.
    return { status: "queue_unavailable", remaining, reason: response.configError ?? failure };
  }
  const output = [response?.stdout, response?.stderr].join("\n");
  let state = "delivery_unconfirmed";
  if (response?.status === 0) {
    state = /(?:warn|fail|unable|could not|cannot).*resum|resum[^\n]*(?:fail|unavailable)/i.test(
      output,
    )
      ? "resume_pending"
      : "queued";
  }
  await marker(join(reservation, state));
  return { status: state, remaining };
}

async function run([command, date, arg], now) {
  if (command === "status") return status(now);
  if (["result", "relay", "delivery", "claim", "asked"].includes(command)) {
    const saved = await getResult(date, now);
    if (command === "result") {
      if (!saved) return { status: "pending" };
      requireValue(saved.requestId === arg, "review_request_mismatch");
      return { status: "checked", remaining: saved.rows.length };
    }
    if (command === "relay") {
      requireValue(saved && saved.requestId === arg, "review_request_mismatch");
      return relayQuestion(reviewDir, date, saved.rows.length);
    }
    requireValue(saved && saved.rows.length > 0, "no_questions_to_deliver");
    if (command === "delivery") return { date, rows: saved.rows, pageId };
    if (command === "claim")
      requireValue(Number(arg) <= saved.rows.length, "question_count_mismatch");
    return questionMarker(reviewDir, command, date, Number(arg), now);
  }
  if (command === "finish") {
    requireValue(day(date) === dates.format(now), "review_date_mismatch");
    const window = await verifiedWindow(date, now);
    requireValue(window && window.requestId === arg, "verified_receipt_required");
    const rows = questionsFromNotion(await inputJson());
    requireValue(!(await status(now)).windows.length, "review_windows_remaining");
    const result = { hash: window.hash, requestId: arg, pageId, rows };
    await mkdir(reviewDir, { recursive: true, mode: 0o700 });
    if (!(await publishLedgerRecord(resultPath(date), result))) {
      requireValue(
        digest(await readJson(resultPath(date))) === digest(result),
        "review_result_conflict",
      );
    }
    return { status: "checked", remaining: result.rows.length };
  }
  requireValue(command === "rows" || command === "reviewed", "unknown_action");
  const window = await verifiedWindow(date, now);
  requireValue(window && window.hash === arg, "verified_receipt_required");
  if (command === "rows") {
    const { bank, annual } = await inputJson();
    return reviewRows(window, bank, annual);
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
