// Read-only evidence for the review worker. Inputs are the fiscal year's IBK A:M
// and annual B:N blocks with their actual firstRow. Row numbers never identify a payment.
import { keyOf, ledgerEntries } from "../.agents/skills/dgkma-bank-ledger/scripts/compare-ibk.mjs";
import { timestamp } from "../.agents/skills/dgkma-bank-ledger/scripts/ibk-transactions.mjs";

let input = "";
for await (const chunk of process.stdin) input += chunk;
const { bank, annual, bankRow, year } = JSON.parse(input);
if (!Number.isInteger(year) || !Number.isSafeInteger(bankRow))
  throw new Error("회계연도와 은행 행 확인 필요");
function entries(block, kind) {
  const { found, issues } = ledgerEntries(block, kind, year + "-01-01", year + "-12-31");
  if (issues.length) throw new Error(kind + " 거래 범위 대조 필요");
  return found;
}
const deposits = entries(bank, "bank");
const target = deposits.find((r) => r.row === bankRow);
if (!target?.description?.trim() || !(target.amount > 0)) throw new Error("적요 있는 입금 행 필요");
const annualByKey = new Map();
for (const r of entries(annual, "annual")) {
  const key = keyOf(r);
  if (annualByKey.has(key)) throw new Error("일반계좌 장부에 거래 키 중복");
  annualByKey.set(key, r.row);
}
const history = deposits
  .filter(
    (r) => r.at < target.at && r.amount === target.amount && r.description === target.description,
  )
  .map((r) => {
    const row = annualByKey.get(keyOf(r));
    if (row === undefined) throw new Error("과거 입금 원장·장부 대조 필요");
    const i = row - annual.firstRow;
    const parent = annual.values[i];
    const split = parent[1] === "분개" && parent[5] === "분개";
    const parts = [];
    for (let j = split ? i + 1 : i; j < annual.values.length; j++) {
      const cell = annual.values[j];
      if (split && ((cell[3] != null && cell[3] !== "") || timestamp(cell[0]) !== r.at)) break;
      parts.push({
        row: annual.firstRow + j,
        amount: cell[2],
        category: cell[5],
        memo: cell[6],
        uuid: cell[12] ?? null,
      });
      if (!split) break;
    }
    const duesMatched =
      parts.length > 0 &&
      parts.every(
        (p) =>
          p.category === "회비수입" &&
          p.memo === year + "년도 회비" &&
          p.uuid &&
          Number.isSafeInteger(p.amount) &&
          p.amount > 0,
      ) &&
      parts.reduce((n, p) => n + p.amount, 0) === r.amount;
    return { bankRow: r.row, row, split, duesMatched, parts };
  });
console.log(JSON.stringify({ bankRow, matches: history.length, history }));
