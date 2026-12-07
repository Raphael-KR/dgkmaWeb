import { accountingCore } from "./accounting-core.mjs";
import { digest } from "./rights-onboarding-files.mjs";
import { firstGreetingFor } from "./rights-onboarding-plan.mjs";
import * as k from "./rights-kakao.mjs";

function paymentTime(p) {
  const at = p.paymentAt?.replace(" ", "T");
  if (!at) throw new Error("기존 발신과 대조할 회비 입금 시각 확인 필요");
  return /(?:Z|[+-]\d\d:\d\d)$/.test(at) ? at : at + "+09:00";
}

function personalRoom(p, s, friend, owner) {
  const room = k.directRoom(friend.id, owner);
  const ids = [p.direct?.id, s.firstGreeting?.roomId, s.direct?.roomId].filter(Boolean);
  if (!room) {
    if (ids.length || s.firstGreeting?.receipt || s.direct?.receipt)
      throw new Error("기존 1:1 방 ID 재조회 필요");
    return null;
  }
  if (
    ids.some((id) => id !== room.id) ||
    !(
      room.title === p.direct?.title ||
      (room.title === friend.saved && [p.desired, p.target.saved].includes(friend.saved))
    )
  )
    throw new Error("승인한 친구의 1:1 방 ID·제목 불일치");
  return room;
}

function readOutgoing(p, s, key, body, room, owner) {
  const attempt = s[key];
  if (attempt?.bodyHash && attempt.bodyHash !== digest(body))
    throw new Error("기존 발송 시도와 승인 본문 불일치");
  if (!room) return null;
  const at = attempt?.at ?? paymentTime(p),
    mark = attempt?.watermark ?? "0";
  const log = k.sent(room.id, owner, body, mark, at);
  if (attempt?.receipt && attempt.receipt !== log) throw new Error("기록된 1:1 발신과 원본 불일치");
  if (log && !attempt?.receipt)
    s[key] = {
      ...attempt,
      at,
      watermark: mark,
      roomId: room.id,
      bodyHash: digest(body),
      receipt: log,
    };
  return log;
}

export function verifyPersonal(plan, p, s, friend) {
  const room = personalRoom(p, s, friend, plan.owner);
  if (s.firstGreeting)
    readOutgoing(p, s, "firstGreeting", p.firstGreeting ?? firstGreetingFor(p), room, plan.owner);
  if (s.direct) readOutgoing(p, s, "direct", p.invite, room, plan.owner);
  return room;
}

async function deliver({ plan, p, s, friend, key, body, room, save, beforeWrite }) {
  if (readOutgoing(p, s, key, body, room, plan.owner)) return;
  const previous = s[key];
  if (previous && previous.stage !== "not_started") throw new Error("기존 1:1 발신 결과 확인 대기");
  const first = key === "firstGreeting";
  const request = {
    groupTitle: plan.group.title,
    friendName: friend.saved,
    roomTitle: room?.title ?? friend.saved,
    body,
  };
  k.groupAction("direct-open", request);
  room = personalRoom(p, s, friend, plan.owner);
  let ready,
    priorLog = null;
  if (first) {
    ready = k.groupAction("direct-state", request);
    if (!ready.twoMembers || (ready.roomId && ready.roomId !== room?.id))
      throw new Error("친구 프로필에서 연 1:1 방 확인 필요");
  } else {
    if (!room) throw new Error("회비 안내를 보낼 1:1 방 번호 확인 필요");
    priorLog = s.firstGreeting?.receipt ?? k.priorOutgoing(room.id, plan.owner);
    ready = k.sendDirect(room, body, { owner: plan.owner, priorLog });
    if (
      ready.status !== "ready" ||
      ready.sent !== false ||
      ready.chat_id !== room.id ||
      ready.title !== room.title ||
      typeof ready.app_session !== "string" ||
      !ready.app_session ||
      !(
        ready.identity_source === "app_room_id" ||
        (priorLog && ready.identity_source === "outgoing_receipt")
      )
    )
      throw new Error("회비 안내를 보낼 방·앱 세션 미확인 · " + ready.status);
  }
  if (readOutgoing(p, s, key, body, room, plan.owner)) return;
  const mark = room ? k.lastLog(room.id) : "0";
  const resume =
    ready.composer === "approved" &&
    previous?.stage === "not_started" &&
    previous.bodyHash === digest(body) &&
    previous.watermark === mark &&
    (first || previous.appSession === ready.app_session);
  if (!(ready.composer === "empty" || resume))
    throw new Error("1:1 방에 다른 초안 또는 출처 미확인 초안이 있습니다.");
  if (k.friend(plan.owner, "name", friend.saved, p.desired).id !== friend.id)
    throw new Error("전송 직전 친구 ID·저장 이름 불일치");
  s[key] = {
    at: previous?.at ?? new Date().toISOString(),
    watermark: previous?.watermark ?? mark,
    roomId: room?.id ?? null,
    bodyHash: digest(body),
    stage: "reserved",
  };
  if (!first) s[key].appSession = ready.app_session;
  await save();
  beforeWrite(first ? "firstGreeting" : "directNotice");
  try {
    const result = first
      ? k.groupAction("direct-send", { ...request, useOpenRoom: true, resumeDraft: resume })
      : k.sendDirect(room, body, {
          owner: plan.owner,
          priorLog,
          session: ready.app_session,
          resume,
        });
    s[key].stage = ["submitted", "submitted_unverified"].includes(result.status)
      ? "submitted_unverified"
      : "outcome_unknown";
  } catch (error) {
    s[key].stage = (first ? error.beforeGroupSubmit : error.beforeNativeSubmit)
      ? "not_started"
      : "outcome_unknown";
    await save();
    if (!readOutgoing(p, s, key, body, personalRoom(p, s, friend, plan.owner), plan.owner))
      throw error;
    return;
  }
  await save();
  if (!readOutgoing(p, s, key, body, personalRoom(p, s, friend, plan.owner), plan.owner))
    throw new Error("1:1 발신 원본 확인 대기");
}

export async function ensureNotice(plan, p, s, friend, save, beforeWrite) {
  let room = verifyPersonal(plan, p, s, friend);
  const step = accountingCore("notice", {
    delivered:!!(s.direct?.receipt || readOutgoing(p, s, "direct", p.invite, room, plan.owner)),
    directPending:!!s.direct && s.direct.stage !== "not_started", newRoom:!p.direct,
    greeted:!!s.firstGreeting?.receipt, greetingPending:!!s.firstGreeting && s.firstGreeting.stage !== "not_started",
    hasGreeting:!!p.firstGreeting,
  });
  if (step === "complete") return;
  if (step === "firstGreeting") {
    await deliver({
      plan,
      p,
      s,
      friend,
      key: "firstGreeting",
      body: p.firstGreeting,
      room,
      save,
      beforeWrite,
    });
    room = personalRoom(p, s, friend, plan.owner);
  }
  await deliver({ plan, p, s, friend, key: "direct", body: p.invite, room, save, beforeWrite });
}
