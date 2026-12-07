import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const relative = (name) => fileURLToPath(new URL(name, import.meta.url));
let executable;

export function corePath() {
  if (executable) return executable;
  if (import.meta.url.includes(".app/Contents/Resources/workflow/"))
    return relative("./AccountingCore");

  const source = relative("./AccountingCore.swift");
  const build = relative("../../local-backups/dgkma-automation-build");
  const hash = createHash("sha256").update(readFileSync(source)).digest("hex");
  const target = join(build, "AccountingCore-" + process.arch + "-" + hash);
  if (!existsSync(target)) {
    mkdirSync(build, { recursive: true, mode: 0o700 });
    const stage = mkdtempSync(join(build, "swift-core-"));
    try {
      const binary = join(stage, "AccountingCore");
      const result = spawnSync("/usr/bin/swiftc", [
        "-O", "-module-cache-path", join(build, "module-cache"), source, "-o", binary,
      ], { encoding: "utf8" });
      if (result.error) throw result.error;
      if (result.status !== 0) throw new Error("Swift 회계 계산기 빌드 실패");
      renameSync(binary, target);
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  }
  executable = target;
  return target;
}

export function accountingCore(operation, input) {
  const run = spawnSync(corePath(), [operation], {
    input: JSON.stringify(input), encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
  });
  if (run.error) throw run.error;
  if (run.status !== 0) {
    const detail = run.status === 65 && run.stderr.trim();
    throw new Error(detail || "Swift 회계 계산 실패 (" + operation + ")");
  }
  return JSON.parse(run.stdout);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const run = spawnSync(corePath(), process.argv.slice(2), { stdio: "inherit" });
  process.exitCode = run.status ?? 1;
}
