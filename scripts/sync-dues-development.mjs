import { remote } from "./lib/rights-remote.mjs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { prepareDues } from "./lib/dues-sync-plan.mjs";
import {
  candidateProof,
  saveLedgerResult,
  validateWindow,
} from "./lib/rights-onboarding-files.mjs";
import { pendingFor, pendingWindows, recordPending } from "./lib/rights-onboarding-pending.mjs";

const reviewDir = fileURLToPath(
  new URL("../local-backups/community-dues-review/", import.meta.url),
);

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

async function main() {
  const { values } = parseArgs({
    options: {
      apply: { type: "boolean" },
      verify: { type: "boolean" },
      "record-review": { type: "boolean" },
      summary: { type: "boolean" },
      production: { type: "boolean" },
      "initial-evidence": { type: "boolean" },
      review: { type: "string" },
      worker: { type: "string" },
      "onboarding-scope": { type: "string" },
      "verify-pending": { type: "string" },
      "compare-rights": { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  if (
    values.summary &&
    (!values.production ||
      (!values.apply && !values.verify) ||
      values.worker ||
      values["initial-evidence"] ||
      values["onboarding-scope"] ||
      values["verify-pending"])
  )
    throw new Error("집계는 운영 회비 반영 또는 검산 전용입니다.");
  if (values.help) {
    console.log(
      "node scripts/sync-dues-development.mjs [--apply | --verify | --record-review] [--review 비공개대조표] [--production [--initial-evidence | --summary | --verify --compare-rights | --verify --verify-pending 인계파일]]",
    );
    return;
  }
  if (values.worker) {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    const raw = Buffer.concat(chunks).toString("utf8");
    const data = raw ? JSON.parse(raw) : {};
    const result = values.worker.startsWith("production-")
      ? await (
          await import("./lib/dues-production.mjs")
        ).runProduction(values.worker.slice("production-".length), data)
      : await (await import("./lib/dues-sync-development.mjs")).runWorker(values.worker, data);
    process.stdout.write(JSON.stringify(result));
    return;
  }
  if (values.apply && values.verify) throw new Error("적용과 조회 전용 검산 중 하나를 지정하세요.");
  const recordOnly = Boolean(values["record-review"]);
  if (recordOnly && (values.apply || values.verify || values.production))
    throw new Error("--record-review는 개발 검산 기록만 저장하는 독립 명령입니다.");
  const onboarding = values["onboarding-scope"]
    ? JSON.parse(values["onboarding-scope"])
    : undefined;
  const pending = values["verify-pending"]
    ? JSON.parse(await readFile(values["verify-pending"], "utf8"))
    : null;
  const compareRights = Boolean(values["compare-rights"]);
  if (
    (pending || onboarding || compareRights) &&
    (!values.production || values["initial-evidence"])
  )
    throw new Error("안내 판정과 권리 대조는 일반 운영 검산(--production) 전용입니다.");
  if (compareRights && (!values.verify || values.summary || pending || onboarding))
    throw new Error("권리 대조는 --production --verify --compare-rights로 별도 실행하세요.");
  if (pending && (!values.verify || values.apply || onboarding))
    throw new Error("미처리 명단은 --production --verify 전용입니다.");
  if (onboarding) {
    validateWindow(onboarding);
    if (!values.apply && !values.verify)
      throw new Error("검산이 끝나야 신규 권리회원을 판정할 수 있습니다.");
  }
  const windows = pending ? pendingWindows(pending) : undefined;
  if (values["initial-evidence"] && !values.production)
    throw new Error("--initial-evidence에는 --production이 필요합니다.");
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
  const mode = recordOnly
    ? "record-review"
    : values.apply
      ? "apply"
      : values.verify
        ? "verify"
        : "preview";
  const result = await remote(mode, input);
  const report = (message) => {
    if (!values.summary) console.log(message);
  };
  let production, assessment;
  // Print the committed change count before read-back so a lost response can be retried safely.
  report(
    JSON.stringify({
      mode,
      added: result.added,
      corrected: result.corrected,
      changedRows: result.changedRows,
    }),
  );
  const checked = values.apply || recordOnly ? await remote("verify", input) : result;
  if (
    (values.apply || recordOnly) &&
    checked.reviewTimeInstalled &&
    checked.recordedThrough !== result.checkedThrough
  )
    throw new Error("새 연결에서 읽은 검산 범위가 대조한 마지막 입금과 다릅니다.");
  report(
    JSON.stringify(
      {
        receipts: checked.receipts,
        sheetYears: years,
        memberYears: checked.years,
        unidentified: checked.unidentified,
        mismatches: checked.mismatches,
        remaining: checked.added + checked.corrected,
        checkedThrough: checked.checkedThrough,
        recordedThrough: checked.recordedThrough,
      },
      null,
      2,
    ),
  );
  if (values.production) {
    if (checked.mismatches !== 0 || checked.added !== 0 || checked.corrected !== 0) {
      if (values.apply || values.verify) throw new Error("개발 원장 검산 차이가 있습니다.");
      report(JSON.stringify({ production: "개발 원장 반영·검산 후 운영 미리보기 가능" }));
      return;
    }
    const request = {
      devVersion: checked.dbVersion,
      totals,
      initial: Boolean(values["initial-evidence"]),
    };
    const preview = await remote("production-preview", request);
    report(JSON.stringify({ production: preview }));
    if (values.apply) {
      if (request.initial && !preview.protectedTarget) {
        report(JSON.stringify({ production: await remote("production-structure", request) }));
      }
      report(JSON.stringify({ production: await remote("production-apply", request) }));
    }
    if (values.apply || values.verify) {
      let window;
      if (onboarding || pending) {
        const rows = new Set((windows ?? [onboarding]).flatMap((w) => w.entries.map((e) => e.row)));
        const bank = snapshot.bank.filter((e) => rows.has(e.row));
        const year =
          onboarding &&
          new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" })
            .format(new Date(onboarding.queriedAt))
            .slice(0, 4);
        const backlog = year
          ? (await pendingFor(year)).map((p) => candidateProof(p.member, p.paymentAt))
          : [];
        window = { onboarding, pendingWindows: windows, backlog, bank };
      }
      const { assessment: reviewed, ...verified } = await remote("production-verify", {
        ...request,
        window,
        compareRights,
      });
      assessment = reviewed;
      if (
        verified.mode !== "verify" ||
        verified.protectedTarget !== true ||
        checked.reviewTimeInstalled !== true ||
        verified.reviewTimeInstalled !== true ||
        !checked.checkedThrough ||
        !Number.isFinite(Date.parse(checked.checkedThrough)) ||
        checked.recordedThrough !== checked.checkedThrough ||
        verified.recordedThrough !== checked.checkedThrough ||
        verified.receipts !== checked.receipts ||
        verified.added !== 0 ||
        verified.corrected !== 0 ||
        verified.memberYearDifferences !== 0
      )
        throw new Error("개발·운영 회비 증분, 회원별 금액·횟수 또는 마지막 입금시각 검산 미완료");
      production = {
        status: "verified",
        receipts: verified.receipts,
        allocations: verified.allocations,
        remaining: verified.added + verified.corrected,
        memberYearDifferences: verified.memberYearDifferences,
        recordedThrough: verified.recordedThrough,
      };
      if (values.summary) console.log(JSON.stringify(production));
      report(JSON.stringify({ production: verified }));
    }
  }
  if ((onboarding || pending) && (!production || !assessment || assessment.blocked))
    throw new Error(
      "운영 원장 검산 후 신규 안내 보류 · 운영 자격 조회 확인 필요 (" +
        (assessment?.blocked ?? "unverified") +
        ")",
    );
  if (onboarding) {
    const ledgerResult = await saveLedgerResult(onboarding, assessment, {
      database: "neondb",
      production,
      mismatches: checked.mismatches,
      remaining: checked.added + checked.corrected,
    });
    report(JSON.stringify({ ledgerResult }));
  }
  if (pending) {
    if (!assessment.pendingResults || !assessment.currentRights)
      throw new Error("회비수입과 운영 DB의 회원별 검산을 확인하세요.");
    report(
      JSON.stringify(
        await recordPending(pending, assessment.pendingResults, assessment.currentRights),
      ),
    );
  }
}

main().catch((e) => {
  // Do not print provider responses, connection strings or private review contents.
  const msg =
    e.code || e instanceof SyntaxError ? "개발 원장 연결 또는 입력 형식을 확인하세요." : e.message;
  for (const line of String(msg).split("\n").slice(0, 12))
    console.error("회비 검산: " + line.replace(/^회비 검산: /, ""));
  process.exitCode = 1;
});
