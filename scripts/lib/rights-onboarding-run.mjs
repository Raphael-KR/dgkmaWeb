import { accountingCore } from "./accounting-core.mjs";
import { join } from "node:path";
import {
  candidateProof,
  contactView,
  home,
  readJson,
  serializeRecord,
  verifiedRight,
  writeJson,
} from "./rights-onboarding-files.mjs";
import { remote } from "./rights-remote.mjs";
import { alreadyNamed, welcomePreview } from "./rights-onboarding-plan.mjs";
import { ensureNotice, verifyPersonal } from "./rights-onboarding-direct.mjs";
import * as k from "./rights-kakao.mjs";

const journalPath = join(home, "progress.json");
const clock = () => new Date().toISOString();
const hold = (message) => {
  throw new Error(message);
};
const rowKey = (plan, p) => [plan.owner, plan.group?.id, p.year, p.id].join("/");
const initial = () => ({ people: {}, welcomes: {} });
const koreaDay = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());

// Historical approvals remain available for readback. For every uncompleted
// action fetch fresh production evidence without sending Kakao data to Replit.
async function revalidate(plan, people) {
  if (!plan.ledgerWindow || !people.length) return [];
  try {
    const response = await remote("production-rights", {
      members: people.map((person) => candidateProof(person)),
    });
    return response.currentRights;
  } catch {
    return [];
  }
}
async function readJournal() {
  try {
    return await readJson(journalPath);
  } catch (e) {
    if (e.code === "ENOENT") return initial();
    throw e;
  }
}
function assertScope(plan) {
  if (k.account() !== plan.owner) hold("카카오 계정 변경");
  k.sameGroup(plan.group, plan.owner);
}
function assertIdentity(plan, p, verifyScope = assertScope) {
  verifyScope(plan);
  const f = k.friend(plan.owner, "id", p.target.id, p.desired);
  if (f.id !== p.target.id) hold("친구 ID 재조회 불일치");
  return f;
}
function phase(p, s) {
  return {
    id: p.id,
    name: p.name,
    year: p.year,
    ledgerRows: p.fees.map((f) => f.row),
    eligibility: "회원 → 권리회원",
    alias: s.alias?.result ?? (alreadyNamed(p.target?.saved) ? "오류 · 이미 정회원" : "대기"),
    firstGreeting: s.firstGreeting?.receipt
      ? "발신 확인"
      : s.firstGreeting
        ? "발신 확인 대기"
        : p.direct
          ? "기존 1:1 방"
          : "대기",
    direct: s.direct?.receipt ? "발신 확인" : s.direct ? "발신 확인 대기" : "대기",
    invite: s.invite?.receipt ? "초대 기록 확인" : s.invite ? "초대 결과 확인 대기" : "대기",
    entry:
      s.presentBefore || (p.participation === "present" && !s.invite)
        ? "기참여"
        : s.entry
          ? "입장 확인"
          : s.invite?.receipt
            ? "입장 대기"
            : "대기",
    welcome: s.welcomed ? "게시 확인" : s.welcomeClaim ? "게시 결과 확인 대기" : "대기",
    issue:
      s.issue ??
      p.issue ??
      (!s.direct?.receipt && !s.firstGreeting?.receipt ? p.directIssue : null) ??
      (p.participation === "unknown" && !s.entry && !s.presentBefore
        ? "방 참여 여부 미확인"
        : null),
  };
}
function proveInvite(s, plan, p, unlocked = false) {
  if (!s.invite) return;
  const { id } = plan.group,
    mark = s.invite.watermark;
  const log = k.inviteReceipt(id, plan.owner, p.target.id, mark);
  if (s.invite.receipt && s.invite.receipt !== log)
    hold("저장한 초대 기록과 권리회원방 원본 불일치");
  if (log) s.invite.receipt = log;
  if (s.invite.receipt && !s.entry) {
    const coverage = k.membership(plan.group, p.target.id, plan.owner),
      present = coverage === "present";
    const spoke = present ? null : k.spokeAfter(id, p.target.id, s.invite.receipt, plan.owner);
    if (present || spoke)
      s.entry = {
        at: clock(),
        evidence: present ? "현재 방 참여자 ID" : "초대 후 본인 발신",
        log: spoke,
      };
    else if (unlocked && coverage === "unknown") {
      const f = assertIdentity(plan, p);
      if (
        f.saved &&
        k.friend(plan.owner, "name", f.saved, p.desired).id === p.target.id &&
        k.groupAction("member-lookup", { groupTitle: plan.group.title, friendName: f.saved })
          .status === "member_in_current_roster"
      )
        s.entry = {
          at: clock(),
          evidence: "친구 ID가 일치한 초대 기록과 현재 대화상대 명단의 저장 대화명",
        };
    }
  }
}
async function one(plan, p, s, unlocked, save, beforeWrite) {
  if (p.issue || !p.target) hold(p.issue || "친구 확인 필요");
  const f = assertIdentity(plan, p);
  if (s.targetId && s.targetId !== f.id) hold("이 회원의 이전 작업과 친구 ID 불일치");
  s.targetId = f.id;
  if (s.invite) {
    verifyPersonal(plan, p, s, f);
    if (!s.direct?.receipt) hold("초대 기록에 대응하는 1:1 안내 확인 필요");
    proveInvite(s, plan, p, unlocked);
    return;
  }
  const present = k.membership(plan.group, f.id, plan.owner);
  if (s.presentBefore || p.participation === "present" || present === "present")
    s.presentBefore = true;
  // A previously observed new alias may be our saved result after an interrupted request.
  if (f.saved !== p.target.saved && f.saved !== p.desired)
    hold("계획 작성 후 친구 이름 변경 · 새 미리보기 필요");
  if (f.saved === null && f.profile !== p.target.profile)
    hold("기존 프로필 이름 변경 · 새 미리보기 필요");
  if (alreadyNamed(f.saved)) {
    s.alias = {
      ...s.alias,
      result: s.alias?.attempt && f.saved === p.desired ? "변경 재조회 확인" : "오류 · 이미 정회원",
    };
  } else {
    if (!unlocked) hold("대화명 변경은 잠금 해제 앱 선택 필요");
    if (s.alias?.attempt) hold("이전 대화명 변경 요청 결과 확인 대기");
    s.alias = { attempt: clock() };
    await save();
    beforeWrite("rename");
    try {
      k.rename(plan.owner, f, p.desired);
    } catch (e) {
      if (e.beforeNativeSubmit) delete s.alias;
      throw e;
    }
    if (k.friend(plan.owner, "id", f.id, p.desired).saved !== p.desired)
      hold("대화명 저장 결과 미확인");
    s.alias.result = "변경 재조회 확인";
  }
  if (s.presentBefore) return;
  const current = k.friend(plan.owner, "id", f.id, p.desired);
  const name = current.saved;
  if (!name) hold("현재 저장된 친구 대화명 확인 필요");
  const unique = k.friend(plan.owner, "name", name, p.desired);
  if (unique.id !== f.id) hold("초대 화면에서 동일 표시 이름을 구별할 수 없음");
  if (s.firstGreeting || s.direct) verifyPersonal(plan, p, s, current);
  if (!unlocked) hold("1:1 발송·초대는 잠금 해제 앱 선택 필요");
  await ensureNotice(plan, p, s, current, save, beforeWrite);
  if (!s.direct?.receipt) hold("1:1 회비 안내 발신 확인 대기");
  await save();
  const finalFriend = assertIdentity(plan, p);
  if (finalFriend.saved !== name || k.friend(plan.owner, "name", name, p.desired).id !== f.id)
    hold("초대 직전 친구 이름 변경");
  if (k.membership(plan.group, f.id, plan.owner) === "present") {
    s.presentBefore = true;
    return;
  }
  const availability = k.groupAction("prepare-invite", {
    groupTitle: plan.group.title,
    friendName: name,
  }).status;
  if (availability === "already_in_group") {
    s.presentBefore = true;
    return;
  }
  if (availability !== "invitable") hold("1:1 발신 확인 · 권리회원방 초대 대상 선택 확인 필요");
  s.invite = {
    at: clock(),
    watermark: k.lastLog(plan.group.id),
    absent: "초대 대상 선택창에서 단일 친구 확인",
  };
  await save();
  beforeWrite("invite");
  try {
    const res = k.groupAction("invite", { groupTitle: plan.group.title, friendName: name });
    if (res.status === "submitted") s.invite.submitted = true;
  } catch (e) {
    if (e.beforeGroupSubmit) delete s.invite;
    else proveInvite(s, plan, p, unlocked);
    if (!s.invite?.receipt) throw e;
    return;
  }
  proveInvite(s, plan, p, unlocked);
}

export async function executePlan(
  archivedPlan,
  { apply, unlocked, welcomeHash, lockFd, blockWrites = false, onWelcomeApproved },
) {
  if (apply && k.mcpOnly()) hold("카카오톡 쓰기는 수동 처리 대기");
  const plan = await contactView(archivedPlan);
  let journal = await readJournal();
  let saved = serializeRecord(journal);
  const issues = new Map(),
    entrants = [],
    welcomeChecks = [];
  const writeAttempts = { rename: 0, firstGreeting: 0, directNotice: 0, invite: 0, welcome: 0 };
  let checkedScope = false;
  function verifyScope() {
    if (!checkedScope) assertScope(plan);
    checkedScope = k.mcpOnly();
  }
  function beforeWrite(kind) {
    writeAttempts[kind]++;
    if (!apply || blockWrites) hold("카카오 쓰기 직전 차단 · " + kind);
  }
  async function save() {
    if (!apply || blockWrites) return;
    const value = serializeRecord(journal);
    if (value === saved) return;
    await writeJson(journalPath, journal);
    saved = value;
  }
  async function platformWrite(batch, args) {
    if (!apply || blockWrites || lockFd == null) hold("진행 원장을 변경할 적용 잠금 확인 필요");
    await save();
    let result, failure;
    try {
      result = k.welcomeAction(batch, args, lockFd);
    } catch (error) {
      failure = error;
    }
    // Reload the platform's reservation and receipt even when the child timed out.
    try {
      journal = await readJson(journalPath);
      saved = serializeRecord(journal);
    } catch (cause) {
      const error = new Error("환영 처리 후 진행 원장을 다시 열 수 없습니다.", { cause });
      error.journalUnavailable = true;
      throw error;
    }
    if (failure) throw failure;
    return result;
  }
  const claims = new Set(),
    unverifiedWelcome = new Set();
  const rights =
    apply && !blockWrites
      ? await revalidate(
          plan,
          plan.people.filter((p) => {
            const s = journal.people[rowKey(plan, p)];
            return !p.issue && p.target && !s?.invite && !s?.welcomed && !s?.welcomeClaim;
          }),
        )
      : [];
  for (const p of plan.people) {
    const key = rowKey(plan, p),
      s = (journal.people[key] ??= {});
    try {
      const linked = new Set(
        Object.keys(journal.welcomes).filter((h) => journal.welcomes[h]?.keys?.includes(key)),
      );
      if (s.welcomeClaim) linked.add(s.welcomeClaim);
      const action = accountingCore("route", {
        claimCount: linked.size,
        welcomed: !!s.welcomed,
        apply: !!apply,
        target: !!p.target,
        hasIssue: !!p.issue,
        hasPersonalEvidence: !!(s.firstGreeting || s.direct || s.invite),
      });
      for (const hash of linked) claims.add(hash);
      if (s.allocations && !p.fees.some((f) => s.allocations.includes(f.allocation)))
        hold("해당 연도에 다른 입금으로 처리한 이력 있음 · 재초대 확인 필요");
      s.allocations ??= p.fees.map((f) => f.allocation);
      if (action === "advance") {
        if (
          !s.invite &&
          !blockWrites &&
          !p.issue &&
          p.target &&
          !verifiedRight(p, rights, koreaDay())
        )
          hold("운영 명부·납부·권리회원 자격 재확인 전까지 안내 보류");
        delete s.issue;
        await one(plan, p, s, unlocked, save, beforeWrite);
      } else if (action === "verify") {
        delete s.issue;
        const f = assertIdentity(plan, p, verifyScope);
        if (s.targetId && s.targetId !== f.id) hold("이 회원의 이전 작업과 친구 ID 불일치");
        verifyPersonal(plan, p, s, f);
        if (s.invite && !s.direct?.receipt) hold("초대 기록에 대응하는 1:1 안내 확인 필요");
        proveInvite(s, plan, p);
        if (linked.size && !(s.direct?.receipt && s.invite?.receipt && s.entry))
          hold("기존 환영 게시의 안내·초대·입장 근거 확인 필요");
      }
      if (s.entry && !s.welcomed && !linked.size) {
        const f = assertIdentity(plan, p, verifyScope);
        if (!s.direct?.receipt || !s.invite?.receipt)
          hold("환영 전 1:1 안내와 초대 발신 확인 필요");
        if (!f.saved || k.friend(plan.owner, "name", f.saved, p.desired).id !== f.id)
          hold("멘션 수신자 표시 이름이 유일하지 않음");
        if (k.membership(plan.group, f.id, plan.owner) === "absent") hold("입장 후 퇴장 확인");
        entrants.push({ person: p, alias: f.saved });
      }
    } catch (e) {
      s.issue = e.message;
      issues.set(p.id, e.message);
    }
    await save();
  }

  let welcome = null,
    welcomeIssue = null;
  async function verifyClaim(hash) {
    const claim = journal.welcomes[hash];
    if (
      claim?.batch?.hash !== hash ||
      claim.batch.owner !== plan.owner ||
      claim.batch.group.id !== plan.group.id ||
      claim.keys.length !== claim.batch.members.length ||
      new Set(claim.keys).size !== claim.keys.length
    )
      hold("기존 환영 게시의 계정·방·명단 확인 필요");
    for (const m of claim.batch.members) {
      const keys = claim.keys.filter(
        (key) => key.startsWith(plan.owner + "/" + plan.group.id + "/") && key.endsWith("/" + m.id),
      );
      const state = keys.length === 1 && journal.people[keys[0]];
      if (
        !state ||
        state.targetId !== m.friendId ||
        (state.welcomeClaim && state.welcomeClaim !== hash)
      )
        hold("기존 환영문과 수신 회원 연결 불일치");
    }
    const complete =
      claim.receipt &&
      claim.keys.every(
        (key) =>
          journal.people[key].welcomed === claim.receipt &&
          journal.people[key].welcomeClaim === hash,
      );
    const readOnly = !apply || blockWrites || complete;
    const res = readOnly
      ? k.welcomeAction(claim.batch, ["--verify", "--read-only"], lockFd)
      : await platformWrite(claim.batch, ["--verify"]);
    if (
      res.status !== "verified" ||
      !/^[1-9]\d*$/.test(res.receipt ?? "") ||
      res.mentions !== claim.keys.length ||
      (claim.receipt && claim.receipt !== res.receipt)
    )
      hold("환영 게시 원본과 실제 멘션 확인 대기 · " + res.status);
    for (const key of claim.keys) {
      const state = journal.people[key];
      if (apply && !blockWrites && (state.welcomed !== res.receipt || state.welcomeClaim !== hash))
        hold("환영 게시 영수증의 회원별 기록 확인 필요");
      if (state.welcomed && state.welcomed !== res.receipt) hold("회원별 환영 게시 영수증 불일치");
      if (readOnly) state.welcomed = res.receipt;
    }
    welcomeChecks.push({ hash, status: res.status, mentions: res.mentions });
  }
  for (const hash of claims) {
    try {
      await verifyClaim(hash);
    } catch (e) {
      if (e.journalUnavailable) throw e;
      welcomeIssue = e.message;
      for (const person of plan.people) {
        const key = rowKey(plan, person);
        if (
          journal.people[key]?.welcomeClaim === hash ||
          journal.welcomes[hash]?.keys?.includes(key)
        ) {
          unverifiedWelcome.add(person.id);
          issues.set(person.id, e.message);
        }
      }
    }
  }
  try {
    welcome = await welcomePreview(plan.group, plan.owner, entrants);
  } catch (e) {
    welcomeIssue = e.message;
  }
  if (apply && welcomeHash && !claims.has(welcomeHash)) {
    try {
      if (!welcome || welcome.hash !== welcomeHash)
        hold("현재 입장 확인 명단과 환영문으로 다시 승인 필요");
      if (!blockWrites) {
        const members = entrants.map((e) => e.person);
        const verified = await revalidate(plan, members);
        if (!members.every((p) => verifiedRight(p, verified, koreaDay())))
          hold("운영 권리회원 자격 재확인 전까지 환영 게시 보류");
      }
      if (onWelcomeApproved && !blockWrites) await onWelcomeApproved(welcomeHash);
      if (!unlocked) hold("멘션 게시는 잠금 해제 앱 선택 필요");
      k.sameGroup(plan.group, plan.owner);
      for (const { person, alias } of entrants) {
        const f = assertIdentity(plan, person);
        if (
          f.saved !== alias ||
          k.friend(plan.owner, "name", alias, person.desired).id !== f.id ||
          k.membership(plan.group, f.id, plan.owner) === "absent"
        )
          hold("게시 직전 멘션·참여 변경");
      }
      const check = k.welcomeAction(welcome, ["--check"], lockFd);
      if (
        check.status !== "ready" ||
        check.hash !== welcomeHash ||
        check.members !== entrants.length ||
        check.sent !== false
      )
        hold("권리회원방·입장·승인값 확인 대기 · " + check.status);
      if (blockWrites) beforeWrite("welcome");
      const preview = k.welcomeAction(welcome, ["--preview"], lockFd);
      if (
        preview.status !== "preview_verified" ||
        preview.hash !== welcomeHash ||
        preview.members !== entrants.length ||
        preview.sent !== false
      )
        hold("실제 멘션 미리보기 확인 대기 · " + preview.status);
      beforeWrite("welcome");
      try {
        await platformWrite(welcome, ["--approved-sha256", welcomeHash]);
      } catch (e) {
        if (e.journalUnavailable || !journal.welcomes[welcomeHash]) throw e;
      }
      if (!journal.welcomes[welcomeHash]) hold("환영 게시 예약·발신 확인 필요");
      // A confirmed original wins over a missing process reply. Never dispatch a second time.
      await verifyClaim(welcomeHash);
    } catch (e) {
      if (e.journalUnavailable) throw e;
      welcomeIssue = e.message;
    }
  }
  const members = plan.people.map((p) => {
    const row = phase(p, journal.people[rowKey(plan, p)] ?? {});
    if (unverifiedWelcome.has(p.id)) row.welcome = "게시 결과 확인 대기";
    return { ...row, issue: issues.get(p.id) ?? row.issue };
  });
  return {
    members,
    held: plan.held,
    excluded: plan.excluded,
    welcome,
    welcomeIssue,
    welcomeChecks,
    writeAttempts,
  };
}
