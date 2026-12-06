// Explicit paid benchmark on de-identified records from the Dec 5 review.
import { readFile } from "node:fs/promises";
import { assessEvidence } from "./lib/ledger-evidence.mjs";

const rates = {
  "gpt-6-luna": [2.5, 0.25, 12.5],
  "gpt-5.6-luna": [5, 0.5, 30],
  "gpt-6.1-terra": [25, 1.25, 125],
};
const [model, flag] = process.argv.slice(2);
if (
  !Object.hasOwn(rates, model) ||
  (flag && flag !== "--without-rules") ||
  process.argv.length > 4
) {
  console.error(
    "사용법: node scripts/evaluate-ledger-evidence.mjs " +
      Object.keys(rates).join("|") +
      " [--without-rules]",
  );
  process.exit(64);
}
const fixture = new URL(
  "../local-backups/rights-onboarding/general-ledger-review/evidence-benchmark-2026-12-05.json",
  import.meta.url,
);
let saved;
try {
  saved = await readFile(fixture, "utf8");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  console.error("로컬의 비공개 검증 자료 evidence-benchmark-2026-12-05.json을 확인하세요.");
  process.exit(66);
}
const { examples, scope } = JSON.parse(saved);
const cases = examples.map(([id, text]) => ({ id, text, facts: scope[id] }));
const { decisions, metrics } = assessEvidence(cases, { model, applyRules: !flag });
const failedCases = examples.flatMap(([id, , decision, refund, net], i) => {
  const a = decisions[i],
    expected = { id, decision, refund, net };
  const wrong = Object.keys(expected).filter((k) => a[k] !== expected[k]);
  return wrong.length ? [{ id, wrong, actual: a }] : [];
});
const [ir, cr, or] = rates[model];
console.log(
  JSON.stringify({
    model,
    passed: examples.length - failedCases.length,
    cases: examples.length,
    failedCases,
    ...metrics,
    standardCredits:
      (metrics.uncachedInput * ir + metrics.cachedInput * cr + metrics.output * or) / 1e6,
  }),
);
if (failedCases.length) process.exitCode = 2;
