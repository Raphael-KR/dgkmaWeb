import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  digest,
  home,
  readJson,
  readLedgerResult,
  receiptPath,
  writeJson,
} from "./rights-onboarding-files.mjs";
import * as kakao from "./rights-kakao.mjs";
import { pendingFor } from "./rights-onboarding-pending.mjs";

const templates = new URL("../../.agents/skills/dgkma-welcome-member/assets/", import.meta.url);
const template = async (name) => (await readFile(new URL(name, templates), "utf8")).trimEnd();
const honorific = (generation) => (generation <= 15 ? "선배님" : "동문님");
export const alreadyNamed = (alias) => /정회원/.test(alias ?? "");
export const label = (p) => p.generation + "기 " + p.name;
export const firstGreetingFor = (p) =>
  "안녕하세요 졸업" +
  p.generation +
  "기 " +
  p.name +
  " " +
  honorific(p.generation) +
  ".\n" +
  "저는 동국대학교한의과대학동문회에서 수석부회장으로 봉사하고 있는 16기 박종웅입니다.";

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
  const bindings = bindPath ? await readJson(bindPath) : {};
  const backlog = await pendingFor(ledger.scope.to.at.slice(0, 4));
  const members = [],
    held = [...ledger.held],
    excluded = [...ledger.excluded];
  for (const m of ledger.members) {
    if (
      m.before.tier === "일반회원" &&
      m.after.tier === "권리회원" &&
      ["monthly-paid", "annual-paid"].includes(m.after.reason)
    )
      members.push(m);
    else if (
      ["일반회원", "권리회원"].includes(m.before.tier) &&
      ["일반회원", "권리회원"].includes(m.after.tier)
    )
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
  const asOf = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(
    new Date(ledger.scope.queriedAt),
  );
  for (const record of previous.values()) {
    const { member } = record;
    if (fromBank.has(member.id)) continue;
    const current = ledger.currentRights?.find((m) => m.id === member.id) ?? record.current;
    if (current?.on === asOf && current.tier === "권리회원") members.push(member);
    else
      held.push({
        id: member.id,
        name: member.name,
        rows: member.fees.map((f) => f.row),
        reason: "조회 기준일의 현재 권리회원 자격 확인 필요",
      });
  }
  let owner = null,
    group = null,
    connectionIssue = null;
  if (members.length) {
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
  for (const m of members.sort((a, b) => Number(a.generation) - Number(b.generation))) {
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
      admissionDate: m.admissionDate,
      year: m.year,
      fees: m.fees,
      before: m.before,
      after: m.after,
      desired: validGen ? "동국한의" + gen + "기 " + m.name + " 정회원" : null,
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
    if (validGen)
      p.invite = invite
        .replace("{이름}", m.name)
        .replace("{호칭}", honorific(gen))
        .replace("{연도}", String(m.year))
        .replace("{대납표기}", m.fees.every((f) => f.facultyPaid) ? " (외래교수회 대납)" : "");
    try {
      if (!validGen) throw new Error("명부에서 졸업기수·호칭 확인 필요");
      if (!owner) throw new Error(connectionIssue || "카카오 계정 미확인");
      if (prior && bindings[m.id] && bindings[m.id].friendId !== prior.binding.friendId)
        throw new Error("기존 사무국 인계의 친구 ID와 불일치");
      Object.assign(p, await locate(m, owner, bindings[m.id] ?? prior?.binding, p.desired));
      p.direct = kakao.directRoom(p.target.id, owner);
      if (!group) throw new Error(connectionIssue || "초대할 방 미확인");
      p.participation = kakao.membership(group, p.target.id, owner);
      if (!p.direct && p.participation !== "present") p.firstGreeting = firstGreetingFor(p);
    } catch (e) {
      p.issue = e.message;
    }
    people.push(p);
  }
  const seen = new Map();
  for (const p of people.filter((p) => p.target)) {
    if (seen.has(p.target.id))
      seen.get(p.target.id).issue = p.issue = "한 친구 ID가 서로 다른 동문 UUID에 연결됨";
    seen.set(p.target.id, p);
  }
  const plan = {
    schema: "dgkma.rights-plan/1",
    ledger: receiptPath(ledger.scope),
    ledgerHash: digest(ledger),
    owner,
    group,
    people,
    held,
    excluded,
    connectionIssue,
  };
  const hash = digest(plan);
  const canonical = join(home, "plans", hash + ".json");
  const planPath = out || canonical;
  await writeJson(canonical, { plan, hash });
  if (planPath !== canonical) await writeJson(planPath, { plan, hash });
  return { planPath, hash, plan };
}

export async function loadPlan(path) {
  const { plan, hash } = await readJson(path);
  if (
    plan?.schema !== "dgkma.rights-plan/1" ||
    hash !== digest(plan) ||
    plan.ledgerHash !== digest(await readLedgerResult(plan.ledger))
  )
    throw new Error("계획 또는 검산 근거가 바뀌었습니다. 다시 미리보기를 만드세요.");
  return { plan, hash };
}

export async function welcomePreview(group, owner, entrants) {
  if (!entrants.length) return null;
  const ordered = [...entrants].sort((a, b) => a.person.generation - b.person.generation);
  let last = null;
  const lines = ordered.map(({ person: p, alias }) => {
    const academic =
      alias.match(/기\s*\((\d{2})(?:학번)?\)/)?.[1] ?? p.admissionDate?.match(/^\d{2}(\d{2})/)?.[1];
    const grade =
      p.generation !== last
        ? "졸업" + p.generation + "기" + (academic ? "(" + academic + ")" : "") + " "
        : "";
    last = p.generation;
    return grade + p.name + " " + honorific(p.generation) + " @" + alias;
  });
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
  const body = (await template("kakao-welcome.txt")).replace("{회원별 줄}", lines.join(",\n"));
  const batch = { group, owner, members, body, attachments: [] };
  return { ...batch, hash: digest(batch) };
}
