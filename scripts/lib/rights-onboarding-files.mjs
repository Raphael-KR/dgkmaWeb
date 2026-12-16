import { accountingCore } from "./accounting-core.mjs";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const home =
  process.env.DGKMA_AUTOMATION_APP === "1"
    ? join(userInfo().homedir, "Playground/dgkmaWeb/local-backups/rights-onboarding/")
    : fileURLToPath(new URL("../../local-backups/rights-onboarding/", import.meta.url));
// JSON transport uses ordered entries so Swift sees the original property order.
function recordValue(value) {
  if (value === null || value === undefined) return { kind: "null" };
  if (Array.isArray(value)) return { kind: "array", items: Array.from(value, recordValue) };
  switch (typeof value) {
    case "object":
      return {
        kind: "object",
        fields: Object.entries(value)
          .filter(([, v]) => v !== undefined)
          .map(([key, v]) => ({ key, value: recordValue(v) })),
      };
    case "string":
      return { kind: "string", value };
    case "number":
      return Number.isFinite(value) ? { kind: "number", number: value } : { kind: "null" };
    case "boolean":
      return { kind: String(value) };
    default:
      throw new Error("승인 기록에 지원되지 않는 값이 있습니다.");
  }
}
export const digest = (value) => accountingCore("digest", recordValue(value));
export const serializeRecord = (value) => accountingCore("record", recordValue(value));
export const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));
export async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = path + "." + randomUUID() + ".tmp";
  await writeFile(tmp, serializeRecord(value), { flag: "wx", mode: 0o600 });
  await rename(tmp, path);
}

export const followupPath = join(home, "rights-followup.json");
export async function readFollowups(initialize = false) {
  let file;
  try {
    file = await readJson(followupPath);
  } catch (error) {
    if (initialize && error.code === "ENOENT") return { schema: "dgkma.rights-followup/1", events: [] };
    throw new Error("권리회원 회신 기록 조회 불가 · " + (error.code || "JSON"), { cause: error });
  }
  if (initialize) throw new Error("기존 회신 기록이 있습니다. 초기화할 수 없습니다.");
  if (file?.schema !== "dgkma.rights-followup/1" || !Array.isArray(file.events) ||
      file.checksum !== digest(file.events)) throw new Error("권리회원 회신 기록 검증 실패");
  return file;
}

export function contactDecisions(file, mode, candidates = [], changes = []) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
  return accountingCore("contacts", {
    today, mode, history: file.events, changes,
    candidates: candidates.map((p) => ({
      id: typeof p.id === "string" ? p.id : "",
      ...(mode === "reminders" ? { year: p.year, paid: p.paid, due: p.due } : {}),
      friendId: p.target?.id ?? p.friendId, revision: p.intentRevision,
    })),
  });
}

// An in-memory view only. Never edit the signed archive or its hash.
export function filterContacts(plan, file) {
  const { rows } = contactDecisions(file, "existing", [...plan.people, ...plan.held]);
  const excluded = [...plan.excluded];
  const people = plan.people.filter((p, i) => {
    const reason = rows[i].reason;
    if (!reason) return true;
    excluded.push({ id: p.id, name: p.name, reason });
    return false;
  });
  const held = plan.held.filter((p, i) => {
    const reason = rows[plan.people.length + i].reason;
    // Never hide an unresolved bank transaction or missing allocation.
    if (reason !== "권리회원 유지 거부" || p.reason === "거래구분 미확인") return true;
    excluded.push({ id: p.id, name: p.name, reason });
    return false;
  });
  return { ...plan, people, held, excluded };
}
export async function contactView(plan) {
  return filterContacts(plan, await readFollowups());
}

export function receiptPath(scope, result) {
  // Preserve every verification and the immutable receipt referenced by each
  // older approval. A retry on a later day can produce a different decision.
  if (result?.schema === "dgkma.rights-ledger/2")
    return join(home, "verified", digest(result) + ".json");
  return join(
    home,
    "verified",
    digest([scope.source, scope.queriedAt, scope.from, scope.to]) + ".json",
  );
}

// Only the original allocation coordinates travel back to the production
// worker. In particular, no local Kakao contact or binding accompanies them.
export function candidateProof(member, paymentAt = member.paymentAt) {
  return {
    id: member.id,
    year: member.year,
    assessmentOn: member.assessmentOn ?? paymentAt?.slice(0, 10),
    fees: member.fees.map(({ receipt, allocation, amount }) => ({ receipt, allocation, amount })),
  };
}

export function verifiedRight(member, rights, day) {
  const proof = candidateProof(member);
  const matches = rights?.filter(
    (r) =>
      r.id === member.id &&
      r.name === member.name &&
      Number(r.generation) > 0 &&
      Number(r.generation) === Number(member.generation) &&
      r.admissionDate === member.admissionDate &&
      r.assessmentOn === proof.assessmentOn &&
      r.on === day &&
      r.tier === "권리회원" &&
      r.priorYearPayer === false &&
      r.allocations?.length === proof.fees.length &&
      proof.fees.every((f) => r.allocations.includes(f.allocation)),
  );
  return matches?.length === 1;
}

function productionChecks(checks) {
  const prod = checks?.production;
  return (
    checks?.database === "neondb" &&
    prod?.status === "verified" &&
    prod.remaining === 0 &&
    prod.memberYearDifferences === 0 &&
    Number.isFinite(Date.parse(prod.recordedThrough))
  );
}
export function validateWindow(scope) {
  if (
    scope?.source !== "dgkma-ibk-quick-ledger/v1" ||
    !Number.isFinite(Date.parse(scope.queriedAt)) ||
    !Number.isSafeInteger(scope.checksum) ||
    scope.pivot !== scope.checksum ||
    !Number.isSafeInteger(scope.newCount) ||
    scope.newCount < 0 ||
    !scope.from?.at ||
    !scope.to?.at ||
    !Array.isArray(scope.entries) ||
    !Array.isArray(scope.unclassified) ||
    scope.entries.length > scope.newCount
  )
    throw new Error("빠른조회 검산 결과의 기준 거래·체크썸·피벗·건수를 확인하세요.");
}
export async function saveLedgerResult(scope, assessed, checks) {
  validateWindow(scope);
  if (
    checks.mismatches !== 0 ||
    checks.remaining !== 0 ||
    !productionChecks(checks) ||
    !Array.isArray(assessed?.currentRights) ||
    !assessed.checkedOn
  )
    throw new Error("회원별 회비 검산 미완료");
  const result = { schema: "dgkma.rights-ledger/2", scope, checks, ...assessed };
  const path = receiptPath(scope, result);
  await writeJson(path, result);
  return path;
}
export async function readLedgerResult(path) {
  const result = await readJson(path);
  validateWindow(result.scope);
  if (
    (result.schema !== "dgkma.rights-ledger/1" &&
      (result.schema !== "dgkma.rights-ledger/2" || !productionChecks(result.checks))) ||
    result.checks?.mismatches !== 0 ||
    result.checks.remaining !== 0 ||
    digest(result) !== digest(await readJson(receiptPath(result.scope, result)))
  )
    throw new Error("현재 보관된 검산 결과와 입력 파일이 다릅니다. 최신 결과로 계획을 만드세요.");
  return result;
}
