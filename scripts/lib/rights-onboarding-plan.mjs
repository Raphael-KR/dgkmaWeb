import { accountingCore } from "./accounting-core.mjs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  digest,
  contactDecisions,
  filterContacts,
  home,
  readFollowups,
  readJson,
  readLedgerResult,
  receiptPath,
  verifiedRight,
  writeJson,
} from "./rights-onboarding-files.mjs";
import * as kakao from "./rights-kakao.mjs";
import { pendingFor } from "./rights-onboarding-pending.mjs";

const templates = new URL("../../.agents/skills/dgkma-welcome-member/assets/", import.meta.url);
const template = async (name) => (await readFile(new URL(name, templates), "utf8")).trimEnd();
export const alreadyNamed = (alias) => /정회원/.test(alias ?? "");
export const label = (p) => p.generation + "기 " + p.name;
function noticeInput(p, template) {
  return {
    name: p.name,
    generation: Number(p.generation),
    year: Number(p.year),
    facultyPaid: p.fees.every((f) => f.facultyPaid),
    template,
  };
}
export const firstGreetingFor = (p) => accountingCore("notices", [noticeInput(p, "")])[0].greeting;

async function locate(person, owner, binding, desired) {
  if (binding) {
    if (!binding.evidence?.trim() || binding.accountId !== owner)
      throw new Error("연결 근거 또는 카카오 계정 확인 필요");
    const hit = kakao.friend(owner, "id", binding.friendId, desired);
    if (hit.id !== binding.friendId) throw new Error("확인한 친구 ID 조회 실패");
    return { target: hit, identity: binding.evidence };
  }
  // Same-cohort A/B homonyms need an independently reviewed UUID-to-friend mapping.
  if (/[A-Z]$/.test(person.name)) throw new Error("동명이인 A/B의 사무국 확인 연결 필요");
  const base = desired.replace(/ 정회원$/, "");
  const ay = person.admissionDate?.match(/^\d{2}(\d{2})/)?.[1];
  const academic = base.replace("기 ", "기(" + ay + "학번) ");
  const names = [desired, base, ...(ay ? [academic + " 정회원", academic] : [])];
  const hits = new Map();
  for (const name of new Set(names)) {
    const hit = kakao.friend(owner, "name", name, desired);
    if (hit.status === "ambiguous")
      throw new Error("정확 이름에 여러 카카오 친구가 있어 UUID 연결 확인 필요");
    if (hit.id) hits.set(hit.id, hit);
  }
  if (hits.size !== 1)
    throw new Error("정확한 기수·이름의 친구 후보 " + hits.size + "명 · UUID 연결 확인 필요");
  const [target] = hits.values();
  return {
    target,
    identity: "기수·이름 일치 후보 · 아래 동문 UUID와 친구 ID의 연결을 승인할 때 확정",
  };
}

export async function makePlan(path, bindPath, out) {
  const ledger = await readLedgerResult(path);
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
  if (ledger.schema !== "dgkma.rights-ledger/2" || ledger.checkedOn !== today)
    throw new Error("새 안내 계획을 만들려면 기존 조회 구간을 운영 DB에서 다시 검산하세요.");
  const bindings = bindPath ? await readJson(bindPath) : {};
  const asOf = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(
    new Date(ledger.scope.queriedAt),
  );
  const backlog = await pendingFor(asOf.slice(0, 4));
  const members = [],
    held = [...ledger.held],
    excluded = [...ledger.excluded];
  const tiers = accountingCore(
    "eligibility",
    ledger.members.map(({ before, after }) => ({ before, after })),
  );
  for (const [i, m] of ledger.members.entries()) {
    if (tiers[i] === "include") members.push(m);
    else if (tiers[i] === "exclude")
      excluded.push({
        id: m.id,
        name: m.name,
        rows: m.fees.map((f) => f.row),
        reason: m.before.tier + " → " + m.after.tier,
      });
    else
      held.push({
        id: m.id,
        name: m.name,
        rows: m.fees.map((f) => f.row),
        reason: "반영 전후 자격 미확정",
      });
  }
  const fromBank = new Set(members.map((m) => m.id));
  const previous = new Map(
    backlog.filter((b) => b.paymentAt <= ledger.scope.to.at).map((b) => [b.member.id, b]),
  );
  for (const record of previous.values()) {
    const { member } = record;
    if (fromBank.has(member.id)) continue;
    members.push({ ...member, assessmentOn: member.assessmentOn ?? record.paymentAt.slice(0, 10) });
  }
  const priorYearPayers = new Set(ledger.priorYearPayers ?? []);
  const contacts = await readFollowups();
  const { rows: decisions } = contactDecisions(contacts, "plan", members);
  const eligible = [];
  for (const [i, m] of members.entries()) {
    const decision = decisions[i];
    if (decision.reason) {
      if (!priorYearPayers.has(m.id)) excluded.push({ id: m.id, name: m.name, reason: decision.reason });
      continue;
    }
    if (!Array.isArray(ledger.priorYearPayers)) {
      held.push({
        id: m.id,
        name: m.name,
        rows: m.fees.map((f) => f.row),
        reason: "전년도 회비 귀속 대조 필요",
      });
    } else if (!priorYearPayers.has(m.id)) {
      if (verifiedRight(m, ledger.currentRights, ledger.checkedOn)) {
        eligible.push(decision.revision ? { ...m, intentRevision: decision.revision } : m);
      } else
        held.push({
          id: m.id,
          name: m.name,
          rows: m.fees.map((f) => f.row),
          reason: "운영 명부와 납부 당시 전환·현재 권리회원 자격 확인 필요",
        });
    }
  }
  for (const m of members.filter((m) => priorYearPayers.has(m.id))) {
    excluded.push({
      id: m.id,
      name: m.name,
      rows: m.fees.map((f) => f.row),
      reason: "전년도 회비 납부 이력",
    });
  }
  let owner = null,
    group = null,
    connectionIssue = null;
  if (eligible.length) {
    try {
      owner = kakao.account();
      group = kakao.resolveGroup(owner);
    } catch (e) {
      connectionIssue = e.message;
    }
  }
  const invite = await template("kakao-invite.txt");
  let journal;
  try {
    journal = await readJson(join(home, "progress.json"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const people = [];
  const orderedMembers = eligible.sort((a, b) => Number(a.generation) - Number(b.generation));
  const validMembers = orderedMembers.filter(
    (m) => Number.isInteger(Number(m.generation)) && Number(m.generation) > 0,
  );
  const texts = accountingCore(
    "notices",
    validMembers.map((m) => noticeInput(m, invite)),
  );
  const notices = new Map(validMembers.map((m, i) => [m, texts[i]]));
  for (const m of orderedMembers) {
    const notice = notices.get(m);
    const prior = previous.get(m.id),
      state = journal?.people?.[[owner, group?.id, m.year, m.id].join("/")];
    if (!fromBank.has(m.id) && (state?.welcomed || (state?.presentBefore && state.alias?.result)))
      continue;
    const gen = Number(m.generation),
      validGen = Number.isInteger(gen) && gen > 0;
    const p = {
      id: m.id,
      name: m.name,
      generation: validGen ? gen : null,
      ...(m.intentRevision ? { intentRevision: m.intentRevision } : {}),
      admissionDate: m.admissionDate,
      assessmentOn: m.assessmentOn,
      year: m.year,
      fees: m.fees,
      before: m.before,
      after: m.after,
      desired: notice?.desired ?? null,
      origin: fromBank.has(m.id) ? "이번 빠른조회" : "명부 관리 미처리",
      handoff: prior?.source ?? null,
      paymentAt:
        ledger.scope.entries.find((e) => m.fees.some((f) => f.parentRow === e.row))?.at ??
        prior?.paymentAt,
      target: null,
      direct: null,
      directIssue: null,
      identity: null,
      participation: "unknown",
      invite: null,
      attachments: [],
      issue: null,
    };
    if (notice) p.invite = notice.invite;
    try {
      if (!validGen) throw new Error("명부에서 졸업기수·호칭 확인 필요");
      if (!owner) throw new Error(connectionIssue || "카카오 계정 미확인");
      if (prior && bindings[m.id] && bindings[m.id].friendId !== prior.binding.friendId)
        throw new Error("기존 사무국 인계의 친구 ID와 불일치");
      Object.assign(p, await locate(m, owner, bindings[m.id] ?? prior?.binding, p.desired));
      p.direct = kakao.directRoom(p.target.id, owner);
      if (!group) throw new Error(connectionIssue || "초대할 방 미확인");
      p.participation = kakao.membership(group, p.target.id, owner);
      if (!p.direct && p.participation !== "present") p.firstGreeting = notice.greeting;
    } catch (e) {
      p.issue = e.message;
    }
    people.push(p);
  }
  const seen = new Map();
  const resolved = contactDecisions(contacts, "plan", people).rows;
  for (let i = people.length - 1; i >= 0; i--) {
    if (!resolved[i].reason) continue;
    const [p] = people.splice(i, 1);
    held.push({ id: p.id, name: p.name, reason: resolved[i].reason });
  }
  for (const p of people.filter((p) => p.target)) {
    if (seen.has(p.target.id))
      seen.get(p.target.id).issue = p.issue = "한 친구 ID가 서로 다른 동문 UUID에 연결됨";
    seen.set(p.target.id, p);
  }
  const plan = filterContacts({
    schema: "dgkma.rights-plan/1",
    ledger: receiptPath(ledger.scope, ledger),
    ledgerWindow: receiptPath(ledger.scope),
    ledgerHash: digest(ledger),
    owner,
    group,
    people,
    held,
    excluded,
    connectionIssue,
  }, contacts);
  const hash = digest(plan);
  const canonical = join(home, "plans", hash + ".json");
  const planPath = out || canonical;
  await writeJson(canonical, { plan, hash });
  if (planPath !== canonical) await writeJson(planPath, { plan, hash });
  return { planPath, hash, plan };
}

export async function loadPlan(path) {
  const { plan, hash } = await readJson(path);
  if (plan?.schema !== "dgkma.rights-plan/1" || hash !== digest(plan))
    throw new Error("계획 또는 검산 근거가 바뀌었습니다. 다시 미리보기를 만드세요.");
  const ledger = await readLedgerResult(plan.ledger);
  const window = ledger.schema === "dgkma.rights-ledger/2" ? receiptPath(ledger.scope) : undefined;
  if (plan.ledgerHash !== digest(ledger) || plan.ledgerWindow !== window)
    throw new Error("계획 또는 검산 근거가 바뀌었습니다. 다시 미리보기를 만드세요.");
  return { plan, hash };
}

export async function welcomePreview(group, owner, entrants) {
  if (!entrants.length) return null;
  const rendered = accountingCore(
    "welcome",
    entrants.map(({ person: p, alias }) => ({
      generation: p.generation,
      name: p.name,
      alias,
      academic:
        alias.match(/기\s*\((\d{2})(?:학번)?\)/)?.[1] ??
        p.admissionDate?.match(/^\d{2}(\d{2})/)?.[1],
    })),
  );
  const ordered = rendered.order.map((i) => entrants[i]);
  const members = ordered.map(({ person, alias }) => ({
    id: person.id,
    friendId: person.target.id,
    alias,
  }));
  if (
    new Set(members.map((v) => v.friendId)).size !== members.length ||
    new Set(members.map((v) => v.alias)).size !== members.length
  )
    throw new Error("환영 멘션의 계정 또는 표시 이름이 중복되어 개별 확인이 필요합니다.");
  const body = (await template("kakao-welcome.txt")).replace("{회원별 줄}", rendered.lines);
  const batch = { group, owner, members, body, attachments: [] };
  return { ...batch, hash: digest(batch) };
}
