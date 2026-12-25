import { homedir } from "node:os";
import { gzipSync } from "node:zlib";
import { spawn } from "node:child_process";
import { join } from "node:path";

const destination = "dc5e5541-525b-4ad6-b914-2d2db70cb4a9@ssh.sisko.replit.dev";

export function remote(mode, input) {
  return send("scripts/sync-dues-development.mjs --worker " + mode, mode, input);
}

export function remotePosting(input) {
  return send("scripts/ssot/accounting-posting.mjs --worker", "development-posting", input);
}

function send(command, mode, input) {
  return new Promise((resolve, reject) => {
    // The private review (including its HMAC secret) stays on the Mac.
    const p = spawn(
      "ssh",
      [
        "-T",
        "-i",
        join(homedir(), ".ssh", "replit"),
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
        "cd /home/runner/workspace && " +
          (input ? "base64 -d | gzip -dc | " : "") +
          "node --import tsx " +
          command,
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
        // The SSH proxy can prepend a banner or locale warning. Parse one complete JSON object.
        const raw = Buffer.concat(chunks).toString("utf8");
        const start = raw.indexOf("{");
        if (start < 0 || start > 1024) throw new Error();
        resolve(JSON.parse(raw.slice(start)));
      } catch {
        reject(new Error("개발 워크스페이스 응답 형식을 확인하세요: " + mode));
      }
    });
    p.stdin.end(input ? gzipSync(JSON.stringify(input)).toString("base64") + "\n" : "");
  });
}
