import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { codex } from "./automation-codex.mjs";

// Only facts established from the account records, handoff or the operator belong here.
export function outsideGeneralAccount(facts = {}) {
  return (
    facts.specialHandoff === true ||
    (facts.generalDebit === false &&
      facts.differentCard === true &&
      (facts.separateSettlement === false ||
        (facts.differentApproval === true && facts.differentTicket === true)))
  );
}

const decisions = ["pair", "need_proof", "refund_receipt_only", "outside"];
const money = (v) => Number.isSafeInteger(v) && v >= 0;
const scopeFields = [
  "specialHandoff",
  "generalDebit",
  "differentCard",
  "separateSettlement",
  "differentApproval",
  "differentTicket",
];

export function evidenceCases(input) {
  if (!Array.isArray(input) || !input.length || input.length > 30)
    throw new Error("invalid_evidence_batch");
  const ids = new Set();
  return input.map((c) => {
    if (
      typeof c?.id !== "string" ||
      !/^[A-Z][A-Z0-9_-]{0,15}$/.test(c.id) ||
      ids.has(c.id) ||
      typeof c.text !== "string" ||
      !c.text.trim() ||
      c.text.length > 2400 ||
      /https?:\/\/|@|\d{7,}|\d{2,}-\d{2,}-\d{2,}/i.test(c.text)
    )
      throw new Error("invalid_anonymous_evidence");
    ids.add(c.id);
    const facts = c.facts ?? {};
    if (
      typeof facts !== "object" ||
      Array.isArray(facts) ||
      Object.keys(facts).some((k) => !scopeFields.includes(k) || typeof facts[k] !== "boolean")
    )
      throw new Error("invalid_evidence_facts");
    return {
      id: c.id,
      text: c.text.trim(),
      facts: Object.fromEntries(
        scopeFields.filter((k) => Object.hasOwn(facts, k)).map((k) => [k, facts[k]]),
      ),
    };
  });
}

// Text judgements are proposals. This subprocess has no accounting or messaging tools.
export function assessEvidence(input, { model = "gpt-6-luna", applyRules = true } = {}) {
  const cases = evidenceCases(input);
  const resolved = new Map();
  for (const c of cases) {
    if (applyRules && outsideGeneralAccount(c.facts))
      resolved.set(c.id, { id: c.id, decision: "outside", refund: null, net: null });
  }
  const remainder = cases.filter((c) => !resolved.has(c.id));
  const deterministic = resolved.size;
  let metrics = {
    deterministic,
    completedTurns: 0,
    toolUses: 0,
    uncachedInput: 0,
    cachedInput: 0,
    output: 0,
    durationMs: 0,
  };
  if (remainder.length) {
    const prompt = [
      "다음 익명화한 기록을 독립적으로 판정한다. 입력에 있는 근거만 사용한다. 도구 호출과 외부 작업은 없다.",
      "id, decision, refund, net 네 필드의 JSON 객체 배열만 출력하라. 순서는 입력과 같다.",
      "decision은 일반계좌 원결제·환입 연결이면 pair, 증빙 부족이면 need_proof, 영수증은 확인됐고 은행 환입 미확인이면 refund_receipt_only, 일반회계 범위 밖이면 outside다.",
      "refund는 이 일반회계 건에 증빙으로 확인한 환불액, net은 통장에서 실제로 확인한 해당 결제와 환입의 순비용이다. 미확인·범위 밖의 값은 null이다.",
      ...remainder.map((c) => c.id + ". " + c.text),
    ].join("\n");
    const temp =
      process.env.DGKMA_AUTOMATION_APP === "1"
        ? join(userInfo().homedir, "Playground/dgkmaWeb/tmp")
        : fileURLToPath(new URL("../../tmp", import.meta.url));
    mkdirSync(temp, { recursive: true });
    const dir = mkdtempSync(join(temp, "ledger-model-"));
    try {
      const start = performance.now();
      const run = spawnSync(
        codex,
        [
          "exec",
          "--ignore-user-config",
          "--ephemeral",
          "--json",
          "--sandbox",
          "read-only",
          "--skip-git-repo-check",
          "--disable",
          "apps",
          "--disable",
          "plugins",
          "--disable",
          "shell_tool",
          "--disable",
          "unified_exec",
          "--disable",
          "multi_agent",
          "--disable",
          "memories",
          "--disable",
          "code_mode",
          "-c",
          "project_doc_max_bytes=0",
          "-c",
          'web_search="disabled"',
          "-c",
          'model_reasoning_effort="low"',
          "-C",
          dir,
          "-m",
          model,
          "-",
        ],
        { cwd: dir, input: prompt, encoding: "utf8", timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
      );
      const events = (run.stdout ?? "")
        .split("\n")
        .filter(Boolean)
        .map((s) => JSON.parse(s));
      const finished = events.filter((e) => e.type === "turn.completed");
      const messages = events.filter(
        (e) => e.type === "item.completed" && e.item?.type === "agent_message",
      );
      const tools = events.filter(
        (e) =>
          ["item.started", "item.completed"].includes(e.type) &&
          !["agent_message", "reasoning"].includes(e.item?.type),
      );
      const u = finished.at(-1)?.usage;
      if (run.status !== 0 || finished.length !== 1 || !messages.length || tools.length || !u)
        throw new Error("evidence_model_unverified");
      metrics = {
        deterministic,
        completedTurns: 1,
        toolUses: 0,
        uncachedInput: u.input_tokens - u.cached_input_tokens,
        cachedInput: u.cached_input_tokens,
        output: u.output_tokens,
        durationMs: Math.round(performance.now() - start),
      };
      if (![metrics.uncachedInput, metrics.cachedInput, metrics.output].every(money))
        throw new Error("invalid_usage");
      const answer = JSON.parse(
        messages.at(-1).item.text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""),
      );
      if (!Array.isArray(answer) || answer.length !== remainder.length)
        throw new Error("invalid_evidence_response");
      for (const [i, a] of answer.entries()) {
        if (
          !a ||
          a.id !== remainder[i].id ||
          !decisions.includes(a.decision) ||
          Object.keys(a).length !== 4 ||
          !(a.decision === "pair"
            ? money(a.refund) && a.refund > 0 && money(a.net)
            : a.decision === "refund_receipt_only"
              ? money(a.refund) && a.refund > 0 && a.net === null
              : a.refund === null && a.net === null)
        )
          throw new Error("invalid_evidence_response");
        resolved.set(a.id, a);
      }
    } finally {
      rmdirSync(dir);
    }
  }
  return { decisions: cases.map((c) => resolved.get(c.id)), metrics };
}
