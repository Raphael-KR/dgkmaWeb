import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const home =
  process.env.DGKMA_AUTOMATION_APP === "1"
    ? join(userInfo().homedir, "Playground/dgkmaWeb/local-backups/rights-onboarding/")
    : fileURLToPath(new URL("../../local-backups/rights-onboarding/", import.meta.url));
export const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));
export async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = path + "." + randomUUID() + ".tmp";
  await writeFile(tmp, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  await rename(tmp, path);
}
export function receiptPath(scope) {
  return join(
    home,
    "verified",
    digest([scope.source, scope.queriedAt, scope.from, scope.to]) + ".json",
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
    (scope.entries.length && checks.database !== "heliumdb")
  )
    throw new Error("회원별 회비 검산 미완료");
  const path = receiptPath(scope);
  const result = { schema: "dgkma.rights-ledger/1", scope, checks, ...assessed };
  await writeJson(path, result);
  return path;
}
export async function readLedgerResult(path) {
  const result = await readJson(path);
  validateWindow(result.scope);
  if (
    result.schema !== "dgkma.rights-ledger/1" ||
    result.checks?.mismatches !== 0 ||
    result.checks.remaining !== 0 ||
    digest(result) !== digest(await readJson(receiptPath(result.scope)))
  )
    throw new Error("현재 보관된 검산 결과와 입력 파일이 다릅니다. 최신 결과로 계획을 만드세요.");
  return result;
}
