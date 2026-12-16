import { accountingCore } from "./accounting-core.mjs";
import { spawnSync } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  digest,
  home,
  readJson,
  readLedgerResult,
  serializeRecord,
  writeJson,
} from "./rights-onboarding-files.mjs";
import { loadPlan, makePlan } from "./rights-onboarding-plan.mjs";
import { recheckClassifications } from "../general-ledger-review.mjs";
import { executePlan } from "./rights-onboarding-run.mjs";
import { mcpOnly } from "./rights-kakao.mjs";

const indexPath = join(home, "daily-plans.json");
const schema = "dgkma.rights-daily/1";
const sha = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const scopeOf = (plan) => digest(plan.ledgerWindow ?? plan.ledger);
function canonical(hash) {
  if (!sha(hash)) throw new Error("계획 승인값 형식 오류");
  return join(home, "plans", hash + ".json");
}
async function optional(read, missing) {
  try {
    return await read();
  } catch (e) {
    if (e.code === "ENOENT") return missing;
    throw e;
  }
}
async function registry() {
  const index = await optional(() => readJson(indexPath), { schema, current: {}, approvals: {} });
  if (index?.schema !== schema || !index.current || !index.approvals)
    throw new Error("예약 계획 원장 형식 오류");
  return index;
}

// Called only under the shared lock. A preview can select a plan, never approve it.
export async function selectForDaily(plan, hash, manual) {
  if (digest(plan) !== hash) throw new Error("계획 내용의 승인값 불일치");
  const path = canonical(hash);
  const copy = await optional(() => readJson(path), null);
  if (!copy) await writeJson(path, { plan, hash });
  else if (copy.hash !== hash || digest(copy.plan) !== hash) throw new Error("보관한 계획 불일치");
  const index = await registry(),
    before = serializeRecord(index);
  const scope = scopeOf(plan);
  const current = index.current[scope];
  if (manual && current && current !== hash) {
    const selected = await loadPlan(canonical(current));
    const excluded = new Set(
      selected.plan.excluded.filter((e) => e.reason === "전년도 회비 납부 이력").map((e) => e.id),
    );
    if (plan.people.some((p) => excluded.has(p.id)))
      throw new Error("전년도 납부 확인으로 종결된 안내 계획입니다.");
  }
  index.current[scope] = hash;
  if (manual) {
    if (manual.confirm !== hash) throw new Error("명시적 계획 승인값 불일치");
    const existing = index.approvals[hash];
    index.approvals[hash] = {
      ...existing,
      planHash: manual.confirm,
      unlockedApp: manual.unlocked,
      confirmedAt: existing?.confirmedAt ?? new Date().toISOString(),
    };
  }
  if (serializeRecord(index) !== before) await writeJson(indexPath, index);
}
export async function rememberWelcome(planHash, welcomeHash) {
  const index = await registry(),
    approval = index.approvals[planHash];
  if (approval?.planHash !== planHash || !sha(welcomeHash))
    throw new Error("환영문에 대응하는 수동 계획 승인 확인 필요");
  if (approval.welcomeHash === welcomeHash) return;
  approval.welcomeHash = welcomeHash;
  approval.welcomeConfirmedAt = new Date().toISOString();
  await writeJson(indexPath, index);
}

export async function activePlans(index) {
  const active = new Map(Object.entries(index.current));
  // Old completed batches predate registration. Their posting proof selects the reviewed
  // plan for readback without granting permission to send anything.
  const rootFiles = await optional(() => readdir(home), []);
  const history = rootFiles.filter((name) => name.endsWith("환영게시.json"));
  if (history.length) {
    const journal = await optional(() => readJson(join(home, "progress.json")), { welcomes: {} });
    for (const name of history) {
      const r = await readJson(join(home, name));
      const approval = r.groupPostApproval,
        verified = r.verifiedWelcome,
        claim = journal.welcomes?.[approval?.hash];
      if (
        !sha(r.planHash) ||
        !verified?.originalLogId ||
        verified.approvedBatchHash !== approval?.hash ||
        claim?.receipt !== verified.originalLogId ||
        claim.batch.hash !== approval.hash
      )
        continue;
      const archived = await optional(() => readJson(canonical(r.planHash)), null);
      if (!archived || archived.hash !== r.planHash || digest(archived.plan) !== r.planHash)
        continue;
      const { plan } = archived;
      if (
        active.has(scopeOf(plan)) ||
        plan.owner !== claim.batch.owner ||
        plan.group?.id !== claim.batch.group.id
      )
        continue;
      active.set(scopeOf(plan), r.planHash);
    }
  }
  // User-created plans from before the registry are visible as unapproved drafts.
  // Keep one revision per verified bank window, even when several drafts exist.
  const dir = join(home, "plans");
  const files = (await optional(() => readdir(dir), [])).filter((n) =>
    /^[a-f0-9]{64}\.json$/.test(n),
  );
  const candidates = await Promise.all(
    files.map(async (name) => ({ name, mtime: (await stat(join(dir, name))).mtimeMs })),
  );
  candidates.sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name));
  for (const { name } of candidates) {
    const candidate = await readJson(join(dir, name));
    if (
      !candidate.plan?.ledger ||
      name !== candidate.hash + ".json" ||
      digest(candidate.plan) !== candidate.hash
    )
      throw new Error("보관 계획의 내용과 파일명 불일치");
    const scope = scopeOf(candidate.plan);
    if (!active.has(scope)) active.set(scope, candidate.hash);
  }
  return active;
}

const macConsoleProbe = `
import os, plistlib, subprocess, sys

def console_unlocked(data):
    roots = [data] if isinstance(data, dict) else data
    if not isinstance(roots, list) or len(roots) != 1 or not isinstance(roots[0], dict):
        return False
    root = roots[0]
    users = root.get('IOConsoleUsers')
    if not isinstance(users, list) or not all(isinstance(u, dict) and type(u.get('kCGSSessionOnConsoleKey')) is bool for u in users):
        return False
    active = [u for u in users if u['kCGSSessionOnConsoleKey']]
    if len(active) != 1:
        return False
    session = active[0]
    uid = session.get('kCGSSessionUserIDKey')
    if type(uid) is not int or uid != os.getuid():
        return False
    flags = [record[key] for record, key in ((root, 'IOConsoleLocked'), (session, 'CGSSessionScreenIsLocked')) if key in record]
    return bool(flags) and all(flag is False for flag in flags)

data = subprocess.check_output(['/usr/sbin/ioreg', '-a', '-n', 'Root', '-d', '1'], timeout=5)
sys.exit(0 if console_unlocked(plistlib.loads(data)) else 1)
`;

export function consoleUnlocked() {
  if (process.platform !== "darwin") return false;
  const check = spawnSync("/usr/bin/python3", ["-c", macConsoleProbe], {
    stdio: "ignore",
    timeout: 8000,
  });
  return check.status === 0 && !check.error;
}
export function dailyReport(status = "success") {
  return {
    date: new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date()),
    status,
    plans: 0,
    members: 0,
    complete: 0,
    pending: 0,
    pendingApproval: 0,
    pendingVerification: 0,
    pendingManual: 0,
    held: 0,
    failedPlans: 0,
    busy: 0,
    firstGreetings: 0,
    directNotices: 0,
    invites: 0,
    entries: 0,
    welcomePosts: 0,
    welcomeMentions: 0,
    writeAttempts: { rename: 0, firstGreeting: 0, directNotice: 0, invite: 0, welcome: 0 },
  };
}
function memberDecisions(result, approval) {
  return accountingCore("members", {
    members: result.members,
    manual: mcpOnly(),
    approved: Boolean(approval),
    pendingWelcome:
      result.welcome && result.welcome.hash !== approval?.welcomeHash
        ? result.welcome.members.map((person) => person.id)
        : [],
  });
}
// The caller already holds apply.lock. A plain status check must never enter this path.
async function refreshHeldPlans(index, report) {
  const candidates = [];
  for (const [key, hash] of Object.entries(index.current)) {
    if (index.approvals[hash]) continue;
    try {
      const { plan, hash: verified } = await loadPlan(canonical(hash));
      if (hash !== verified || scopeOf(plan) !== key) throw new Error("plan_scope_mismatch");
      if (
        plan.people.length ||
        !plan.held.length ||
        !plan.held.every((item) => item.reason === "거래구분 미확인")
      )
        continue;
      const { scope } = await readLedgerResult(plan.ledger);
      if (digest(plan.held) === digest(scope.unclassified)) candidates.push({ hash, scope });
    } catch {
      // The normal plan loop below reports the invalid archive once.
      continue;
    }
  }
  const updates = await recheckClassifications(candidates);
  for (const update of updates) {
    try {
      if (update.status === "rejected") throw update.reason;
      if (!update.value) continue;
      const { hash, scope } = update.value;
      const project = join(home, "..", "..");
      const checked = spawnSync(
        process.execPath,
        [
          join(project, "scripts", "sync-dues-development.mjs"),
          "--production",
          "--verify",
          "--onboarding-scope",
          JSON.stringify(scope),
        ],
        { cwd: project, encoding: "utf8", timeout: 300_000, stdio: ["ignore", "pipe", "ignore"] },
      );
      if (checked.status !== 0) throw new Error("reassessment_unavailable");
      const { ledgerResult } = JSON.parse(checked.stdout.trim().split("\n").at(-1));
      const verified = await readLedgerResult(ledgerResult);
      if (digest(verified.scope) !== digest(scope)) throw new Error("reassessment_window_changed");
      if (verified.held.length) continue;
      const next = await makePlan(ledgerResult);
      const key = scopeOf(next.plan);
      if (index.current[key] !== hash || index.approvals[next.hash] || next.plan.held.length)
        continue;
      await selectForDaily(next.plan, next.hash);
    } catch {
      // Do not lose another verified window when this source is unavailable.
      report.failedPlans++;
    }
  }
}

export async function runDaily({ lockFd, blockWrites, refreshClassifications = false }) {
  const report = dailyReport();
  if (refreshClassifications) {
    if (!blockWrites || !mcpOnly()) throw new Error("read_only_reassessment_required");
    try {
      await refreshHeldPlans(await registry(), report);
    } catch {
      // Keep the original holds visible even on a source outage.
      report.failedPlans++;
    }
  }
  const index = await registry(),
    active = await activePlans(index);
  const people = new Map(),
    welcomed = new Set();
  for (const [scope, hash] of active) {
    report.plans++;
    try {
      const input = canonical(hash);
      const { plan, hash: verifiedHash } = await loadPlan(input);
      if (scopeOf(plan) !== scope || verifiedHash !== hash)
        throw new Error("예약 대상과 현재 계획 불일치");
      const approval = index.current[scope] === hash ? index.approvals[hash] : null;
      if (
        approval &&
        (approval.planHash !== hash ||
          !Number.isFinite(Date.parse(approval.confirmedAt)) ||
          typeof approval.unlockedApp !== "boolean" ||
          (approval.welcomeHash &&
            (!sha(approval.welcomeHash) ||
              !Number.isFinite(Date.parse(approval.welcomeConfirmedAt)))))
      )
        throw new Error("저장된 일정 승인 정보 불일치");
      const options = { apply: false, unlocked: false, lockFd, blockWrites };
      let result = await executePlan(plan, options);
      let decisions = memberDecisions(result, approval);
      const outstanding = decisions.some((d) => !d.complete) || Boolean(result.welcomeIssue);
      if (outstanding && !blockWrites && !mcpOnly() && approval?.unlockedApp && consoleUnlocked()) {
        await loadPlan(input);
        result = await executePlan(plan, {
          ...options,
          apply: true,
          unlocked: true,
          welcomeHash: approval.welcomeHash,
        });
        decisions = memberDecisions(result, approval);
      }
      report.held += result.held.length;
      if (result.welcomeIssue || result.held.length) report.status = "partial";
      for (const check of result.welcomeChecks) {
        if (check.status !== "verified" || welcomed.has(check.hash)) continue;
        welcomed.add(check.hash);
        report.welcomeMentions += check.mentions;
      }
      for (const key of Object.keys(report.writeAttempts))
        report.writeAttempts[key] += result.writeAttempts[key];
      for (const [i, m] of result.members.entries()) {
        const id = m.year + "/" + m.id,
          previous = people.get(id);
        if (!previous || !previous.complete) people.set(id, { member: m, ...decisions[i] });
      }
    } catch {
      report.failedPlans++;
    }
  }
  for (const { member, reason, complete } of people.values()) {
    if (complete) report.complete++;
    else report.pending++;
    if (reason === "approval") report.pendingApproval++;
    if (reason === "verification") report.pendingVerification++;
    if (reason === "manual") report.pendingManual++;
    if (member.firstGreeting === "발신 확인") report.firstGreetings++;
    if (member.direct === "발신 확인") report.directNotices++;
    if (member.invite === "초대 기록 확인") report.invites++;
    if (member.entry === "입장 확인") report.entries++;
  }
  report.members = people.size;
  report.welcomePosts = welcomed.size;
  if (report.failedPlans) report.status = "failed";
  else if (report.pending) report.status = "partial";
  return report;
}
