#!/usr/bin/env node
// The only live Kakao operation here is an individually approved, manual departure.
// The batch review and reminder commands use verified inputs and local files only.
import { spawnSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { accountingCore, corePath } from "./lib/accounting-core.mjs";
import {
  contactDecisions, digest, filterContacts, followupPath, home, readFollowups, readJson, writeJson,
} from "./lib/rights-onboarding-files.mjs";
import * as k from "./lib/rights-kakao.mjs";
import { activePlans, consoleUnlocked } from "./lib/rights-onboarding-daily.mjs";
import { loadPlan } from "./lib/rights-onboarding-plan.mjs";

const usage = [
  "review --input FILE [--initialize] [--confirm SHA256]",
  "reminders --input FILE",
  "status",
  "offboard --input FILE [--confirm SHA256 --unlocked-app --accept-history-loss]",
  "offboard --input FILE --history FILE [--confirm SHA256]",
  "offboard --input FILE --verify --unlocked-app",
  "회신과 전환은 기본 미리보기입니다. 승인값은 사용자 확인 후에만 사용합니다.",
].join("\n");
const now = () => new Date().toISOString();
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
const emit = (r) => console.log(JSON.stringify(r, null, 2));
function requireMatch(value, reason) {
  if (!value) throw new Error(reason);
}
const numeric = (v) => typeof v === "string" && /^[1-9]\d{0,18}$/.test(v);
const statePath = (event) => join(home, "departures", digest([event.id, event.source]) + ".json");
async function stateOf(event) {
  try {
    const state = await readJson(statePath(event));
    requireMatch(state.event === digest(event), "전환 기록의 회신 근거 불일치");
    return state;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
function latestChoice(file, id) {
  return file.events.findLast((e) => e.id === id && ["decline", "resume"].includes(e.kind));
}
async function status(file) {
  const { rows } = contactDecisions({ events: [] }, "review", [], file.events);
  const decisions = new Map(), latest = new Map();
  for (const [i, e] of file.events.entries()) {
    if (e.kind === "decline" || e.kind === "resume") decisions.set(e.id, e);
    latest.set(e.id + "/" + e.year, { index: i + 1, source: e.source, year: e.year, kind: e.kind,
      replied: !!e.replyReceipt, ...rows[i] });
  }
  const departures = [];
  for (const e of decisions.values()) {
    if (e.kind !== "decline") continue;
    const s = await stateOf(e);
    const item = latest.get(e.id + "/" + e.year);
    if (item.kind === "decline") {
      if (s?.renamedAt) item.replied = true;
      if (s?.completedAt) item.steps = [];
      else if (s?.renamedAt) item.steps = ["퇴장과 재초대 제외 확인"];
    }
    departures.push({ index: file.events.indexOf(e) + 1, source: e.source, year: e.year, renamed: !!s?.renamedAt,
      departure: s?.completedAt ? s.result : s?.removingAt ? "verify-removal" : "pending",
      excluded: true });
  }
  const queue = { plans: 0, blocked: 0, unverified: 0 };
  try {
    const selected = await activePlans(await readJson(join(home, "daily-plans.json")));
    for (const [scope, hash] of selected) {
      try {
        requireMatch(/^[a-f0-9]{64}$/.test(hash), "계획 식별자 확인 필요");
        const archived = await loadPlan(join(home, "plans", hash + ".json"));
        const plan = archived.plan;
        requireMatch(archived.hash === hash && scope === digest(plan.ledgerWindow ?? plan.ledger),
          "계획과 예약 조회 구간이 다릅니다.");
        const view = filterContacts(plan, file);
        queue.blocked += view.excluded.slice(plan.excluded.length)
          .filter((row) => row.reason === "권리회원 유지 거부").length;
        queue.plans++;
      } catch { queue.unverified++; }
    }
  } catch { queue.unverified++; }
  if (queue.unverified) process.exitCode = 2;
  emit({ events: file.events.length, latest: [...latest.values()], departures, queue });
}
async function review(file, input, v) {
  requireMatch(Array.isArray(input) && input.length, "회신 자료가 비어 있습니다.");
  const keys = new Set(["id", "year", "source", "day", "kind", "until", "paid", "due",
    "ledgerRow", "friendId", "incomingLog", "replyReceipt"]);
  for (const [i, e] of input.entries()) {
    requireMatch(e && Object.keys(e).every((key) => keys.has(key)), "회신 " + (i + 1) + "번의 필드 확인 필요");
  }
  const { rows, additions, replies } = contactDecisions(file, "review", [], input);
  const links = Object.entries(replies);
  for (const event of additions) {
    requireMatch(!["decline","resume"].includes(event.kind) || numeric(event.incomingLog),
      "유지 의사에 대한 상대의 원본 회신 ID가 필요합니다.");
  }
  const preview = input.map((e, i) => ({
    index: i + 1, source: e.source, year: e.year, kind: e.kind,
    replied: !!e.replyReceipt, ...rows[i],
  }));
  // Hash the ordered input, not the Swift encoder's unordered object output.
  const approval = digest(["rights-review/1", file.checksum ?? null, input]);
  const updates = additions.length + links.length;
  if (v.confirm && updates) {
    requireMatch(v.confirm === approval, "회신 내용 또는 직전 상태 변경 · 다시 확인하세요.");
    const events = [...file.events, ...additions];
    for (const [i, receipt] of links) events[i] = { ...events[i], replyReceipt: receipt };
    contactDecisions({ events }, "review");
    await writeJson(followupPath, { schema: file.schema, events, checksum: digest(events) });
    const saved = await readFollowups();
    requireMatch(saved.checksum === digest(events), "저장한 회신 이력 불일치");
    contactDecisions(saved, "review");
  }
  emit({ mode: v.confirm ? "record" : "preview", preview, approval,
    additions: additions.length, repliesLinked: links.length, saved: v.confirm ? updates : 0 });
}
function reminders(file, input) {
  requireMatch(Array.isArray(input), "안내 후보 배열 필요");
  const { rows } = contactDecisions(file, "reminders", input);
  const eligible = [], excluded = [];
  let outstanding = 0;
  for (const [i, row] of rows.entries()) {
    if (row.reason) excluded.push({ index: i + 1, reason: row.reason });
    else {
      eligible.push({ index: i + 1, remaining: row.remaining });
      outstanding += row.remaining;
    }
  }
  emit({ eligible, excluded, outstanding, count: eligible.length });
}

const warning = "내보내면 해당 멤버에게서 팀채팅방의 모든 정보가 완전히 삭제됩니다.";
function verifySource(x, alias, receipt, event) {
  requireMatch(k.account() === x.owner, "카카오 계정 변경");
  const group = { id: x.groupId, title: k.groupTitle };
  k.sameGroup(group, x.owner);
  const direct = k.directRoom(x.friendId, x.owner);
  requireMatch(direct?.id === x.room, "기존 1:1 방 불일치");
  requireMatch(k.confirmIncoming(x.room, x.friendId, event.incomingLog, receipt.start),
    "해당 회원의 유지 거부 회신 원본을 확인할 수 없습니다.");
  const friend = k.friend(x.owner, "id", x.friendId, alias);
  requireMatch(friend.id === x.friendId && [alias, alias + " 정회원"].includes(friend.saved),
    "같은 친구 ID의 저장 대화명을 확인하세요.");
  requireMatch(k.friend(x.owner, "name", friend.saved, alias).id === x.friendId,
    "저장 이름이 유일하지 않습니다.");
  const sent = k.sent(x.room, x.owner, receipt.body, receipt.baseline, new Date(receipt.start * 1000).toISOString());
  requireMatch(sent === receipt.receipt, "기존 방의 승인 답톡 원본 확인 대기");
  requireMatch((!x.reviewedThrough || (numeric(x.reviewedThrough) && BigInt(x.reviewedThrough) >= BigInt(receipt.receipt))) &&
    k.lastLog(x.room) === (x.reviewedThrough ?? receipt.receipt),
    "답톡 후 대화 변경 · 새 회신을 먼저 검토하세요.");
  return friend;
}

async function offboard(file, x, v) {
  contactDecisions(file, "review");
  const event = latestChoice(file, x.id);
  requireMatch(event?.kind === "decline" && event.source === x.source &&
    event.friendId === x.friendId && [x.owner, x.friendId, x.room, x.groupId].every(numeric) &&
    x.owner !== x.friendId && x.room !== x.groupId, "현재 유지 거부 기록과 동문·친구·방 연결을 확인하세요.");
  const receipt = await readJson(x.receiptFile);
  requireMatch(receipt.status === "verified" && receipt.room === x.room && receipt.closed === true &&
    numeric(receipt.receipt) && numeric(receipt.baseline) && Number.isSafeInteger(receipt.start) &&
    typeof receipt.body === "string" && receipt.body.trim() && Array.isArray(receipt.attachments) &&
    receipt.attachments.length === 0 && typeof receipt.approval === "string" && receipt.approval.trim() &&
    receipt.receipt === event.replyReceipt && BigInt(receipt.receipt) > BigInt(receipt.baseline),
    "해당 회신에 연결한 답톡 발신과 창 정리 기록 확인 필요");
  const initial = { name: x.name, generation: x.generation, saved: receipt.title };
  const { alias } = accountingCore("departure", { ...initial, renamed: false, removing: false, verified: false });
  const prior = await stateOf(event);
  const evidence = { event: digest(event), owner: x.owner, friendId: x.friendId, groupId: x.groupId,
    room: x.room, alias, receipt: receipt.receipt };
  const binding = digest(evidence);
  requireMatch(!prior || prior.binding === binding, "이전 전환과 대상·회신 불일치");
  const state = prior ?? { binding, event: evidence.event };
  const save = () => writeJson(statePath(event), state);
  const step = (saved, matches, after) => accountingCore("departure", {
    ...initial, saved, matches, before: state.before, after,
    renamed: !!state.renamingAt, removing: !!state.removingAt, verified: !!state.completedAt,
  }).action;
  if (state.completedAt) {
    emit({ mode: "already-complete", result: state.result, excluded: true, writes: 0 });
    return;
  }
  const archived = v.history ? await readJson(v.history) : null;
  requireMatch(!v.history || !!archived, "기존 전환 증빙 없음");
  if (!archived) requireMatch(numeric(event.incomingLog) && BigInt(event.incomingLog) <= BigInt(receipt.baseline),
    "본인의 유지 거부 회신 이후 보낸 답톡만 사용할 수 있습니다.");
  if (archived) {
    requireMatch(!prior && archived.friend === x.friendId && archived.room === x.groupId &&
      archived.old === receipt.title && archived.want === alias && archived.approval === receipt.approval &&
      archived.warningAcknowledged === true && Date.parse(archived.renameVerified) >= receipt.start * 1000 &&
      Date.parse(archived.removalStarted) >= Date.parse(archived.renameVerified) &&
      Date.parse(archived.removalVerified) >= Date.parse(archived.removalStarted) &&
      archived.pendingMatches === 0 && archived.activeInviteMatches === 0,
      "기존 전환 증빙의 본인·답톡·대화명·자료 삭제 확인·처리 순서가 다릅니다.");
    state.before = archived.rosterBefore;
    state.removingAt = archived.removalStarted;
    requireMatch(step(archived.want, archived.memberSearchAfter, archived.rosterAfter) === "complete",
      "기존 전환 증빙의 검색 결과와 인원 변화를 확인하세요.");
  }
  const approval = digest(["rights-departure/1", x, binding, digest(receipt), archived, warning]);
  if (!v.confirm && !v.verify) {
    emit({ mode: archived ? "import-preview" : "preview", name: x.name, old: receipt.title, alias,
      group: k.groupTitle, warning, approval, writes: 0 });
    return;
  }
  if (!v.verify) requireMatch(v.confirm === approval, "전환 대상 또는 근거 변경 · 새 미리보기 필요");
  if (archived) {
    Object.assign(state, { renamedAt: archived.renameVerified, completedAt: archived.removalVerified,
      after: archived.rosterAfter, result: "removed", imported: true });
    await save();
    requireMatch((await stateOf(event))?.completedAt === archived.removalVerified, "전환 기록 저장 미확인");
    emit({ mode: "imported", result: state.result, excluded: true, kakaoWrites: 0 });
    return;
  }

  requireMatch(v["unlocked-app"] && !k.mcpOnly() && consoleUnlocked(), "잠금 해제된 Mac의 수동 실행만 허용합니다.");
  requireMatch(v.verify || (v["accept-history-loss"] && x.tier === "일반회원" && x.checkedOn === today()),
    "당일 일반회원 확인과 팀채팅 정보 삭제 영향의 명시적 승인이 필요합니다.");
  let f = verifySource(x, alias, receipt, event);
  const check = { friendName: alias, searchName: x.name, groupId: x.groupId, groupTitle: k.groupTitle };
  if (step(f.saved) === "rename" && !v.verify) {
    state.renamingAt = now();
    await save();
    try {
      k.rename(x.owner, f, alias);
    } catch (error) {
      if (error.beforeNativeSubmit) { delete state.renamingAt; await save(); }
      throw error;
    }
    f = verifySource(x, alias, receipt, event);
  }
  requireMatch(f.saved === alias, "대화명 변경 결과 확인 대기 · 자동 재시도 금지");
  state.renamedAt ??= now();
  await save();
  let found = k.groupAction("departure-lookup", check);
  requireMatch(found.status === "lookup" && found.cleaned && found.before === found.after,
    "멤버 관리 검색 결과 또는 설정창 정리 확인 필요");
  let action = step(f.saved, found.matches, found.after);
  if (action === "remove" && !v.verify) {
    requireMatch(verifySource(x, alias, receipt, event).saved === alias && consoleUnlocked(),
      "내보내기 직전 대화명 또는 잠금 상태 변경");
    state.before = found.before;
    state.removingAt = now();
    await save();
    try {
      const submitted = k.groupAction("departure-remove", {
        ...check, expectedCount: state.before, acceptHistoryLoss: true, approval,
      });
      requireMatch(submitted.status === "submitted" && submitted.cleaned, "설정창 정리와 퇴장 결과 재확인 필요");
    } catch (error) {
      if (error.beforeGroupSubmit) { delete state.removingAt; await save(); }
      throw error;
    }
    found = k.groupAction("departure-lookup", check);
    requireMatch(found.status === "lookup" && found.cleaned && found.before === found.after,
      "멤버 목록 재조회 미확인 · 재제출 금지");
    action = step(alias, found.matches, found.after);
  }
  if (action === "absent") {
    requireMatch(k.membership({ id: x.groupId }, x.friendId, x.owner) !== "present",
      "참여 정보와 멤버 검색이 다릅니다. 퇴장 여부 확인 필요");
  }
  if (action === "complete" || action === "absent") {
    Object.assign(state, { completedAt: now(), result: action === "complete" ? "removed" : "already-absent",
      after: found.after });
    await save();
    requireMatch((await stateOf(event))?.completedAt === state.completedAt, "퇴장 결과 기록 미확인");
  } else process.exitCode = 2;
  emit({ result: state.result ?? action, matches: found.matches, before: state.before, after: found.after,
    excluded: true });
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "--help") { console.log(usage); return; }
  const { values: v } = parseArgs({ args, options: {
    input: { type: "string" }, history: { type: "string" }, initialize: { type: "boolean" },
    confirm: { type: "string" }, "lock-fd": { type: "string" }, verify: { type: "boolean" },
    "accept-history-loss": { type: "boolean" }, "unlocked-app": { type: "boolean" },
  }});
  requireMatch(["review", "reminders", "offboard", "status"].includes(command) &&
    (!v.history || (command === "offboard" && !v["unlocked-app"] && !v["accept-history-loss"])) &&
    (!v.verify || (command === "offboard" && !v.confirm && !v.history)) &&
    (!v.initialize || command === "review") && (!v.confirm || ["review","offboard"].includes(command)), usage);
  const mutating = !!v.confirm || !!v.verify;
  if (mutating) {
    requireMatch(!k.mcpOnly(), "예약·조회 전용 실행에서는 회신 처리 변경 불가");
    const lock = join(home, "apply.lock");
    if (v["lock-fd"] === undefined) {
      await mkdir(home, { recursive: true, mode: 0o700 });
      const child = spawnSync(corePath(), ["member-lock", lock, "0", process.execPath,
        process.argv[1], command, ...args], { stdio: "inherit" });
      if (child.error) throw child.error;
      process.exitCode = child.status ?? 1;
      return;
    }
    requireMatch(/^[0-9]+$/.test(v["lock-fd"]) && spawnSync(corePath(), ["verify-lock", lock],
      { stdio: ["ignore", "ignore", "ignore", Number(v["lock-fd"])] }).status === 0, "작업 잠금 검증 실패");
  }
  const file = await readFollowups(v.initialize);
  if (command === "status") return status(file);
  requireMatch(v.input, usage);
  const input = await readJson(v.input);
  if (command === "review") return review(file, input, v);
  if (command === "reminders") return reminders(file, input);
  return offboard(file, input, v);
}
main().catch((e) => {
  console.error(e instanceof SyntaxError ? "입력 JSON 확인 필요" : e.code || e.message);
  process.exitCode = 1;
});
