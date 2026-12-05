#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { home, saveLedgerResult } from "./lib/rights-onboarding-files.mjs";
import { makePlan, loadPlan } from "./lib/rights-onboarding-plan.mjs";
import { executePlan } from "./lib/rights-onboarding-run.mjs";
import { mcpOnly } from "./lib/rights-kakao.mjs";
import {
  dailyReport,
  rememberWelcome,
  runDaily,
  selectForDaily,
} from "./lib/rights-onboarding-daily.mjs";

const usage = [
  "plan --ledger-result FILE [--bindings FILE] [--out FILE]",
  "status --plan FILE [--block-kakao-writes]",
  "apply --plan FILE [--confirm PLAN_SHA256] [--unlocked-app] [--confirm-welcome WELCOME_SHA256] [--block-kakao-writes]",
  "daily [--block-kakao-writes]",
  "검산된 빠른조회에서 전환자를 판정합니다. plan과 status는 카카오톡을 읽기만 합니다.",
  "apply는 승인값이 없으면 미리보기입니다. 실제 멘션 게시에는 입장 확인 후 나온 환영문 승인값도 필요합니다.",
].join("\n");
const emit = (value) => process.stdout.write(JSON.stringify(value, null, 2) + "\n");

// An inherited kernel flock covers reading, changing and saving the whole batch.
// A killed worker releases it without leaving a stale reservation.
function locked(command) {
  const lockScript = [
    "import fcntl, os, sys",
    "fd=os.open(sys.argv[1],os.O_CREAT|os.O_RDWR,0o600)",
    "try: fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)",
    "except BlockingIOError: sys.exit(75 if sys.argv[4]=='locked-daily' else '다른 신규 권리회원 처리가 진행 중입니다.')",
    "os.set_inheritable(fd,True)",
    "os.execv(sys.argv[2],[sys.argv[2],sys.argv[3],*sys.argv[4:],'--lock-fd',str(fd)])",
  ].join("\n");
  return spawnSync(
    "python3",
    [
      "-c",
      lockScript,
      join(home, "apply.lock"),
      process.execPath,
      process.argv[1],
      command,
      ...process.argv.slice(3),
    ],
    command === "locked-daily"
      ? { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
      : { stdio: "inherit" },
  );
}
function emitDaily(report) {
  const codes = { success: 0, partial: 2, failed: 1 };
  if (!Object.hasOwn(codes, report.status) || !/^\d{4}-\d{2}-\d{2}$/.test(report.date))
    throw new Error("예약 집계 형식 오류");
  const summary = dailyReport(report.status);
  summary.date = report.date;
  function count(value) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error("예약 건수 오류");
    return value;
  }
  for (const key of Object.keys(summary))
    if (typeof summary[key] === "number") summary[key] = count(report[key]);
  for (const key of Object.keys(summary.writeAttempts))
    summary.writeAttempts[key] = count(report.writeAttempts[key]);
  process.stdout.write(JSON.stringify(summary) + "\n");
  process.exitCode = codes[summary.status];
}
async function verifyLock(fd) {
  // Only honor the internal entry with the expected open file and an active lock.
  if (!/^[0-9]+$/.test(fd ?? "")) throw new Error("적용 잠금 없음");
  const check = spawnSync(
    "python3",
    [
      "-c",
      [
        "import fcntl,os,sys",
        "fd=3; other=os.open(sys.argv[1],os.O_RDONLY)",
        "assert os.path.samestat(os.fstat(fd),os.fstat(other))",
        "try: fcntl.flock(other,fcntl.LOCK_EX|fcntl.LOCK_NB)",
        "except BlockingIOError: pass",
        "else: sys.exit(1)",
        "fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)",
      ].join("\n"),
      join(home, "apply.lock"),
    ],
    { stdio: ["ignore", "ignore", "ignore", Number(fd)] },
  );
  if (check.status !== 0) throw new Error("기존 적용 잠금을 검증할 수 없습니다.");
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log(usage);
    return;
  }
  const { values: v } = parseArgs({
    args,
    options: {
      "ledger-result": { type: "string" },
      bindings: { type: "string" },
      out: { type: "string" },
      scope: { type: "string" },
      plan: { type: "string" },
      confirm: { type: "string" },
      "confirm-welcome": { type: "string" },
      "unlocked-app": { type: "boolean" },
      "lock-fd": { type: "string" },
      "block-kakao-writes": { type: "boolean" },
      "kakao-mcp-only": { type: "boolean" },
      summary: { type: "boolean" },
    },
  });
  if (v["kakao-mcp-only"]) {
    if (!["plan", "locked-plan"].includes(cmd))
      throw new Error("--kakao-mcp-only는 계획 작성에 사용합니다.");
    process.env.DGKMA_KAKAO_MCP_ONLY = "1";
  }
  if (cmd === "daily" || cmd === "locked-daily") {
    const allowed = cmd === "daily" ? ["block-kakao-writes"] : ["block-kakao-writes", "lock-fd"];
    if (Object.keys(v).some((key) => !allowed.includes(key))) throw new Error("예약 인수 오류");
    if (cmd === "daily") {
      await mkdir(home, { recursive: true, mode: 0o700 });
      const child = locked("locked-daily");
      if (child.status === 75) {
        emitDaily({ ...dailyReport("partial"), busy: 1 });
        return;
      }
      if (child.error || child.signal || ![0, 1, 2].includes(child.status))
        throw new Error("예약 실행 오류");
      emitDaily(JSON.parse(child.stdout));
      return;
    }
    await verifyLock(v["lock-fd"]);
    emitDaily(
      await runDaily({
        lockFd: Number(v["lock-fd"]),
        blockWrites: Boolean(v["block-kakao-writes"]),
      }),
    );
    return;
  }
  if (cmd === "empty-ledger") {
    const scope = JSON.parse(v.scope);
    if (scope.entries?.length !== 0) throw new Error("회비 거래는 개발 DB 검산이 필요합니다.");
    emit({
      ledgerResult: await saveLedgerResult(
        scope,
        { members: [], held: scope.unclassified, excluded: [] },
        { database: null, mismatches: 0, remaining: 0 },
      ),
    });
    return;
  }
  if (cmd === "plan" && v["ledger-result"]) {
    await mkdir(home, { recursive: true, mode: 0o700 });
    const child = locked("locked-plan");
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
    return;
  }
  if (cmd === "locked-plan" && v["ledger-result"]) {
    await verifyLock(v["lock-fd"]);
    const { plan, hash, planPath } = await makePlan(v["ledger-result"], v.bindings, v.out);
    await selectForDaily(plan, hash);
    if (v.summary) {
      emit({
        planPath,
        approval: hash,
        recipients: plan.people.length,
        fromBank: plan.people.filter((p) => p.origin === "이번 빠른조회").length,
        carried: plan.people.filter((p) => p.origin === "명부 관리 미처리").length,
        held: plan.held.length,
        incomplete: plan.people.filter(
          (p) => p.issue || p.directIssue || p.participation === "unknown",
        ).length,
      });
      return;
    }
    emit({
      planPath,
      approval: hash,
      recipients: plan.people,
      account: plan.owner,
      group: plan.group,
      held: plan.held,
      excluded: plan.excluded,
      connectionIssue: plan.connectionIssue,
    });
    return;
  }
  if (!["apply", "locked-apply", "status"].includes(cmd) || !v.plan) throw new Error(usage);
  const { plan, hash } = await loadPlan(v.plan);
  if (v.confirm && hash !== v.confirm) throw new Error("승인값과 현재 수신자·문안·방이 다릅니다.");
  const apply = cmd !== "status" && v.confirm === hash;
  if (apply && mcpOnly()) throw new Error("카카오톡 쓰기는 수동 처리 대기");
  if (v["confirm-welcome"] && !apply)
    throw new Error("환영문 승인에는 해당 계획의 승인값도 필요합니다.");
  if (cmd === "apply" && apply) {
    await mkdir(home, { recursive: true, mode: 0o700 });
    const child = locked("locked-apply");
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
    return;
  }
  if (cmd === "locked-apply") await verifyLock(v["lock-fd"]);
  const manual = cmd === "locked-apply" && apply && !v["block-kakao-writes"];
  if (manual)
    await selectForDaily(plan, hash, { confirm: v.confirm, unlocked: Boolean(v["unlocked-app"]) });
  const result = await executePlan(plan, {
    apply,
    unlocked: Boolean(v["unlocked-app"]),
    welcomeHash: v["confirm-welcome"],
    lockFd: cmd === "locked-apply" ? Number(v["lock-fd"]) : null,
    blockWrites: Boolean(v["block-kakao-writes"]),
    onWelcomeApproved: manual ? (welcome) => rememberWelcome(hash, welcome) : undefined,
  });
  emit({
    mode: apply ? "apply" : cmd === "status" ? "status" : "preview",
    approval: hash,
    group: plan.group,
    ...(cmd === "apply" && !apply ? { recipients: plan.people } : {}),
    ...result,
  });
}
main().catch((e) => {
  if (["daily", "locked-daily"].includes(process.argv[2]))
    emitDaily({ ...dailyReport("failed"), failedPlans: 1 });
  else {
    console.error(e.message);
    process.exitCode = 1;
  }
});
