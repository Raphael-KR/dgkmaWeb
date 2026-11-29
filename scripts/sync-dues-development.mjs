import { spawn } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { prepareDues } from "./lib/dues-sync-plan.mjs";

const reviewDir = fileURLToPath(
  new URL("../local-backups/community-dues-review/", import.meta.url),
);
const destination = "dc5e5541-525b-4ad6-b914-2d2db70cb4a9@ssh.sisko.replit.dev";

async function readReview(path) {
  if (!path) {
    const names = (await readdir(reviewDir))
      .filter((n) => /^\d{4}-\d{2}-\d{2}-회비수입-대조\.json$/.test(n))
      .sort();
    if (!names.length) throw new Error("기존 사무국 비공개 대조표를 --review로 지정하세요.");
    path = join(reviewDir, names.at(-1));
  }
  return JSON.parse(await readFile(path, "utf8"));
}

function remote(mode, input) {
  return new Promise((resolve, reject) => {
    // The private review (including its HMAC secret) stays on the Mac.
    const p = spawn(
      "ssh",
      [
        "-T",
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=10",
        "-o",
        "ServerAliveInterval=15",
        "-o",
        "ServerAliveCountMax=3",
        "-p",
        "22",
        destination,
        "cd /home/runner/workspace && node scripts/sync-dues-development.mjs --worker " + mode,
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    const chunks = [];
    let stderr = "";
    p.stdout.on("data", (c) => chunks.push(c));
    p.stderr.on("data", (c) => {
      stderr = (stderr + c).slice(-4096);
    });
    p.on("error", reject);
    p.stdin.on("error", (e) => {
      if (e.code !== "EPIPE") reject(e);
    });
    p.on("close", (code) => {
      if (code !== 0)
        return reject(
          new Error(
            stderr
              .split("\n")
              .filter((l) => l.startsWith("회비 검산: "))
              .join("\n") || "개발 워크스페이스 연결 또는 원장 조회에 실패했습니다.",
          ),
        );
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("개발 워크스페이스 응답 형식을 확인하세요."));
      }
    });
    p.stdin.end(input ? JSON.stringify(input) : "");
  });
}

async function main() {
  const { values } = parseArgs({
    options: {
      apply: { type: "boolean" },
      verify: { type: "boolean" },
      review: { type: "string" },
      worker: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(
      "node scripts/sync-dues-development.mjs [--apply | --verify] [--review 비공개대조표]",
    );
    return;
  }
  if (values.worker) {
    const { runWorker } = await import("./lib/dues-sync-development.mjs");
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    const raw = Buffer.concat(chunks).toString("utf8");
    const result = await runWorker(values.worker, raw ? JSON.parse(raw) : {});
    process.stdout.write(JSON.stringify(result));
    return;
  }
  if (values.apply && values.verify) throw new Error("적용과 조회 전용 검산 중 하나를 지정하세요.");
  const review = await readReview(values.review);
  const snapshot = await remote("snapshot");
  const { receipts, totals, proofs, inferred, years } = prepareDues(snapshot, review);
  const input = {
    receipts,
    totals,
    proofs,
    inferred,
    sourceVersion: snapshot.sourceVersion,
    dbVersion: snapshot.dbVersion,
  };
  const mode = values.apply ? "apply" : values.verify ? "verify" : "preview";
  const result = await remote(mode, input);
  // Print the committed change count before read-back so a lost response can be retried safely.
  console.log(
    JSON.stringify({
      mode,
      added: result.added,
      corrected: result.corrected,
      changedRows: result.changedRows,
    }),
  );
  const checked = values.apply ? await remote("verify", input) : result;
  console.log(
    JSON.stringify(
      {
        receipts: checked.receipts,
        sheetYears: years,
        memberYears: checked.years,
        unidentified: checked.unidentified,
        mismatches: checked.mismatches,
        remaining: checked.added + checked.corrected,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  // Do not print provider responses, connection strings or private review contents.
  const msg =
    e.code || e instanceof SyntaxError ? "개발 원장 연결 또는 입력 형식을 확인하세요." : e.message;
  for (const line of String(msg).split("\n").slice(0, 12))
    console.error("회비 검산: " + line.replace(/^회비 검산: /, ""));
  process.exitCode = 1;
});
