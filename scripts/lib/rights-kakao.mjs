import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const groupTitle = "동국한의동문회 권리회원방";
const project = "/Users/raphael/Playground/Extensions/kakao";
const lake = "/Users/raphael/.agents/skills/read-kakao-room-from-lake/scripts/inspect_room.py";
const native = process.env.KAKAOCLI || "/opt/homebrew/bin/kakaocli";
const preview =
  process.env.DGKMA_KAKAO_PREVIEW ||
  project + "/.runtime/cli-friend-name-preview/build/release/kakaocli";
const nameWriter =
  process.env.DGKMA_KAKAO_WRITER ||
  project + "/.runtime/cli-plugin-actions/final-build/release/kakaocli";
const writer = process.env.DGKMA_ACCOUNTING_KAKAOCLI || project + "/scripts/accounting-kakaocli";
const picker = fileURLToPath(new URL("../rights-kakao-group.swift", import.meta.url));
const appCli = join(
  userInfo().homedir,
  "Applications",
  "동국한의동문회 자동화.app",
  "Contents",
  "Resources",
  "workflow",
  "scripts",
  "accounting-kakaocli",
);
export const mcpOnly = () =>
  process.env.DGKMA_AUTOMATION_APP === "1" || process.env.DGKMA_KAKAO_MCP_ONLY === "1";
function requireManual() {
  if (mcpOnly()) throw new Error("카카오톡 앱 조작은 수동 처리 대기");
}

export function call(bin, args, options = {}) {
  const r = spawnSync(bin, args, {
    encoding: "utf8",
    timeout: 40000,
    maxBuffer: 4 * 1024 * 1024,
    ...options,
  });
  if (r.error || r.status !== 0) {
    let code = r.error?.code || "exit " + r.status;
    try {
      code += " " + JSON.parse(r.stdout).status;
    } catch {
      /* upstream may use plain text */
    }
    const diagnostic =
      /screen_locked|source_member_roster_coverage|operation not permitted|permission to view|permission denied|not authorized|no usable local name|window_missing|candidate_missing|room_unconfirmed|target_changed|draft_not_empty|selection_unverified|mention_unverified|control_missing|invite_dialog|composer|exact_group_search_row|accessibility_unavailable|open_invite|room_menu/i.exec(
        r.stderr ?? "",
      );
    const err = new Error(
      (args[0]?.endsWith(".swift") ? args[1] : args[0]) +
        " · " +
        code +
        (diagnostic ? " · " + diagnostic[0] : ""),
    );
    // Set only for a normal rejection positively reported before dispatch by our helper.
    err.beforeGroupSubmit =
      bin === "/usr/bin/swift" &&
      r.status === 1 &&
      !r.error &&
      Boolean(diagnostic) &&
      !r.stderr.includes("write_submitting");
    err.beforeNativeSubmit =
      !r.error &&
      !r.signal &&
      r.status === 78 &&
      ((bin === writer &&
        args[0] === "send" &&
        /^kakaocli\.stage=send_not_started$/m.test(r.stderr)) ||
        (bin === nameWriter &&
          args[0] === "friend-name" &&
          /^kakaocli\.stage=rename_not_started$/m.test(r.stderr)));
    throw err;
  }
  return r.stdout;
}
function json(bin, args, options) {
  return JSON.parse(call(bin, args, options));
}
function source(operation, input) {
  return json(appCli, ["source", operation], { input: JSON.stringify(input) });
}
function query(sql, owner) {
  if (!mcpOnly()) return json(native, ["query", sql]);
  const rows = source("query", { owner: numberId(owner), sql });
  if (!Array.isArray(rows) || !rows.every(Array.isArray))
    throw new Error("카카오톡 MCP 조회 행 형식 오류");
  return rows;
}
function numberId(id) {
  if (typeof id !== "string" || !/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n)
    throw new Error("카카오 ID는 양의 정수 문자열이어야 합니다.");
  return id;
}
const literal = (v) => "'" + String(v).replaceAll("'", "''") + "'";
export function account() {
  if (mcpOnly()) return numberId(source("account", {}));
  // Stop after the documented account line. The later credentials and lifecycle
  // diagnostics in `status` are unrelated to checking the recipient account.
  const readAccount = `import os, pty, re, select, subprocess, sys, time
master, slave = pty.openpty()
process = subprocess.Popen([sys.argv[1], 'status'], stdout=slave, stderr=subprocess.DEVNULL, start_new_session=True)
os.close(slave)
buffer = b''
try:
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        if not select.select([master], [], [], max(0, deadline-time.monotonic()))[0]: break
        try: chunk = os.read(master, 4096)
        except OSError: break
        if not chunk: break
        buffer += chunk
        match = re.search(rb'(?m)^User ID:[ \\t]*(\\d+)[ \\t]*\\r?\\n', buffer)
        if match:
            print(match.group(1).decode('ascii'))
            break
finally:
    if process.poll() is None: process.terminate()
    try: process.wait(timeout=2)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()
    os.close(master)`;
  const id = call("python3", ["-c", readAccount, native]).trim();
  if (!id) throw new Error("카카오 로그인 계정 ID 미확인");
  return numberId(id);
}
function groupFromSource(id) {
  const script = lake.replace("inspect_room.py", "inspect_kakaocli_room.py");
  const args = [script, "--room-name", groupTitle, "--view", "summary"];
  if (id) args.push("--room-source-id", numberId(id));
  const s = json("python3", args, { cwd: "/Users/raphael/.local/share/msl-os" });
  if (
    s.room?.name !== groupTitle ||
    !["team", "normal", "group"].includes(s.room.kind) ||
    (id && s.room.source_room_id !== id)
  )
    throw new Error("권리회원방 제목·유형·ID를 확인하세요.");
  return { id: numberId(s.room.source_room_id), title: groupTitle };
}
function groupFromMcp(owner, id) {
  const current = source("group", { owner: numberId(owner), ...(id ? { id: numberId(id) } : {}) });
  if (current?.title !== groupTitle || (id && current.id !== id))
    throw new Error("카카오톡 MCP 권리회원방 제목·ID 불일치");
  return { id: numberId(current.id), title: groupTitle };
}
export function resolveGroup(owner) {
  if (mcpOnly()) return groupFromMcp(owner);
  let r;
  try {
    r = json("python3", [lake, "--room-name", groupTitle, "--view", "summary"], {
      cwd: "/Users/raphael/.local/share/msl-os",
      timeout: 4500,
    });
  } catch (e) {
    if (!e.message.includes("ETIMEDOUT")) throw e;
  }
  if (!r?.ok || r.room?.name !== groupTitle || !r.freshness?.eligible)
    return groupFromSource(r?.room?.source_room_id);
  return { id: numberId(r.room.source_room_id), title: groupTitle };
}
export function friend(accountId, selector, value, desired) {
  if (mcpOnly()) {
    const result = source("friend", {
      owner: numberId(accountId),
      selector,
      value: selector === "id" ? numberId(value) : value,
      desired,
    });
    if (typeof result?.status !== "string") throw new Error("카카오톡 MCP 친구 조회 상태 누락");
    return result.id ? { ...result, id: numberId(result.id) } : { status: result.status };
  }
  const bin = existsSync(preview) ? preview : native;
  const res = json(bin, [
    "friend-name",
    "preview",
    "--account-id",
    numberId(accountId),
    selector === "id" ? "--friend-id" : "--current-name",
    selector === "id" ? numberId(value) : value,
    "--new-name",
    desired,
  ]);
  if (res.account_id !== accountId) throw new Error("카카오 조회 계정 불일치");
  if (!["change_needed", "already_matches"].includes(res.status)) return { status: res.status };
  return {
    id: numberId(res.friend_id),
    saved: res.friend_nickname,
    profile: res.profile_nickname,
    status: res.status,
  };
}
export function directRoom(id, owner) {
  const rows = query(
    "SELECT DISTINCT CAST(r.chatId AS TEXT),coalesce(nullif(r.chatName,''),nullif(u.friendNickName,''),nullif(u.displayName,''),nullif(u.nickName,''),'') FROM NTChatRoom r LEFT JOIN NTUser u ON u.userId=r.directChatMemberUserId AND coalesce(u.linkId,0)=0 WHERE r.type=0 AND coalesce(r.linkId,0)=0 AND r.directChatMemberUserId=" +
      numberId(id) +
      " LIMIT 2",
    owner,
  );
  if (rows.length > 1 || (rows.length && !rows[0][1]))
    throw new Error("친구의 1:1 방 또는 방 제목이 유일하지 않습니다.");
  if (!rows.length) return null;
  return { id: numberId(rows[0][0]), title: rows[0][1] };
}
export function sameGroup(group, owner) {
  if (!group || group.title !== groupTitle) throw new Error("지정한 권리회원방이 아닙니다.");
  const current = mcpOnly() ? groupFromMcp(owner, group.id) : groupFromSource(group.id);
  if (current.id !== group.id) throw new Error("권리회원방 ID가 변경되었습니다.");
}
export function membership(group, id, accountId) {
  const rows = query(
    "SELECT hex(displayMemberIds),activeMembersCount FROM NTChatRoom WHERE chatId=" +
      numberId(group.id) +
      " ORDER BY lastUpdatedAt DESC, ROWID DESC LIMIT 1",
    accountId,
  );
  if (!rows[0]?.[0]) return "unknown";
  const ids = json(
    "python3",
    [
      "-c",
      "import sys,json,plistlib; print(json.dumps([str(v) for v in plistlib.loads(bytes.fromhex(sys.stdin.read()))]))",
    ],
    { input: rows[0][0] },
  );
  const members = new Set([...ids, numberId(accountId)]);
  if (members.has(numberId(id))) return "present";
  return members.size === Number(rows[0][1]) ? "absent" : "unknown";
}
export function confirmIncoming(room, peer, receipt, before) {
  requireManual();
  if (!Number.isSafeInteger(before)) return false;
  const rows = query(
    "SELECT CAST(logId AS TEXT) FROM NTChatMessage WHERE chatId=" + numberId(room) +
      " AND authorId=" + numberId(peer) + " AND logId=" + numberId(receipt) +
      " AND type=1 AND sentAt<=" + before + " LIMIT 2",
  );
  return rows.length === 1 && rows[0][0] === receipt;
}
export function lastLog(roomId) {
  requireManual();
  const rows = query(
    "SELECT CAST(coalesce(max(logId),0) AS TEXT) FROM NTChatMessage WHERE chatId=" +
      numberId(roomId),
  );
  return String(rows[0][0]);
}
function since(log) {
  if (log === "0") return "0";
  return numberId(log);
}
// Only fetch IDs for the specified owner, room and exact outgoing text.
export function sent(roomId, accountId, body, log, fromTime, mentions = []) {
  const min = Math.floor(Date.parse(fromTime) / 1000);
  if (!Number.isSafeInteger(min)) throw new Error("발신 확인 시작 시각 오류");
  const extra = mentions.length ? ", attachment" : "";
  const rows = query(
    "SELECT CAST(logId AS TEXT)" +
      extra +
      " FROM NTChatMessage WHERE chatId=" +
      numberId(roomId) +
      " AND authorId=" +
      numberId(accountId) +
      " AND sentAt>=" +
      min +
      " AND logId>" +
      since(log) +
      " AND message=" +
      literal(body) +
      " ORDER BY logId LIMIT 2",
    accountId,
  );
  if (rows.length > 1) throw new Error("동일 본인 발신이 여러 건입니다. 추가 전송을 보류합니다.");
  if (!rows.length) return null;
  if (mentions.length) {
    const data = JSON.parse(
      String(rows[0][1] || "{}").replace(/("user_id"\s*:\s*)(\d+)(?=\s*[,}])/g, '$1"$2"'),
    );
    const actual = (data.mentions ?? []).map((m) => String(m.user_id)).sort();
    if (JSON.stringify(actual) !== JSON.stringify([...mentions].sort())) return null;
  }
  return numberId(rows[0][0]);
}
export function rename(accountId, target, desired) {
  requireManual();
  // The installed ID-based editor operates on the visible exact friend row.
  // Filter the Friends tab first, even when a previous person's search is still open.
  try {
    groupAction("friend-search", { groupTitle, friendName: target.saved || target.profile });
  } catch (error) {
    error.beforeNativeSubmit = true;
    throw error;
  }
  return json(nameWriter, [
    "friend-name",
    "apply",
    "--account-id",
    numberId(accountId),
    "--friend-id",
    numberId(target.id),
    "--expected-name",
    target.saved || target.profile,
    "--new-name",
    desired,
  ]);
}
export function priorOutgoing(roomId, owner) {
  requireManual();
  const rows = query(
    "SELECT CAST(logId AS TEXT) FROM NTChatMessage WHERE chatId=" +
      numberId(roomId) +
      " AND authorId=" +
      numberId(owner) +
      " AND type=1 AND logId>0 AND length(message)>0 ORDER BY logId DESC LIMIT 1",
  );
  return rows.length ? numberId(rows[0][0]) : null;
}
export function sendDirect(room, body, { owner, priorLog, session, resume = false }) {
  requireManual();
  const args = ["send", "--chat-id", numberId(room.id), "--expected-title=" + room.title];
  if (priorLog)
    args.push("--receipt-account-id", numberId(owner), "--receipt-log-id", numberId(priorLog));
  if (session) args.push("--app-session=" + session);
  else args.push("--dry-run");
  if (resume) args.push("--resume-matching-draft");
  return json(writer, [...args, "--", body]);
}
export function welcomeAction(batch, args, lockFd) {
  const options = { input: JSON.stringify(batch), timeout: 200000 };
  const cmd = ["welcome", ...args];
  const verifyWithMcp = mcpOnly();
  if (
    verifyWithMcp &&
    !(args.length === 2 && args.includes("--verify") && args.includes("--read-only"))
  )
    requireManual();
  if (verifyWithMcp) cmd.push("--via-mcp");
  if (lockFd != null) {
    cmd.push("--lock-fd", "3");
    options.stdio = ["pipe", "pipe", "pipe", Number(lockFd)];
  }
  const cli = verifyWithMcp ? appCli : writer;
  const result = json(cli, cmd, options);
  if (verifyWithMcp && result?.status === "verified" && result.verificationSource !== "kakao_mcp") {
    const sourceState = result.verificationSource == null ? "출처 누락" : "다른 출처";
    throw new Error("환영 게시 검증 출처 불일치 · 기대값 kakao_mcp · 응답 " + sourceState);
  }
  return result;
}
export function groupAction(action, request) {
  requireManual();
  return json("/usr/bin/swift", [picker, action], {
    input: JSON.stringify(request),
    timeout: 90000,
  });
}

// After an invite, an actual member-authored message is also positive entry evidence
// when the desktop client's current roster is only partial.
export function spokeAfter(roomId, personId, watermark, owner) {
  const rows = query(
    "SELECT CAST(logId AS TEXT) FROM NTChatMessage WHERE chatId=" +
      numberId(roomId) +
      " AND authorId=" +
      numberId(personId) +
      " AND logId>" +
      since(watermark) +
      " AND type=1 ORDER BY logId LIMIT 1",
    owner,
  );
  return rows[0] ? numberId(rows[0][0]) : null;
}

export function inviteReceipt(groupId, owner, friendId, watermark) {
  const rows = query(
    "SELECT CAST(m.logId AS TEXT) FROM NTChatMessage m WHERE m.chatId=" +
      numberId(groupId) +
      " AND m.logId>" +
      since(watermark) +
      " AND m.type=0 AND json_valid(m.message) AND json_extract(m.message,'$.feedType')=1" +
      " AND json_extract(m.message,'$.byLink')=0 AND json_extract(m.message,'$.inviter.userId')=" +
      numberId(owner) +
      " AND EXISTS(SELECT 1 FROM json_each(m.message,'$.members') j WHERE json_extract(j.value,'$.userId')=" +
      numberId(friendId) +
      ") ORDER BY m.logId LIMIT 1",
    owner,
  );
  return rows[0] ? numberId(rows[0][0]) : null;
}
