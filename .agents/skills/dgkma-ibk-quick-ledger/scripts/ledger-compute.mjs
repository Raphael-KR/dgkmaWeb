// Local, read-only calculation entry point for the connector's in-memory snapshots.
import { createInterface } from 'node:readline';
import { checkpointFor, planLedger, verifyLedger } from './ledger-plan.mjs';
import { compareBooks } from '../../dgkma-bank-ledger/scripts/compare-ibk.mjs';
import { timestamp } from '../../dgkma-bank-ledger/scripts/ibk-transactions.mjs';
import { verifiedDuesWindow } from '../../../../scripts/lib/rights-ledger-window.mjs';
import { auditLedgerCategories } from '../../../../scripts/lib/ledger-classification.mjs';

function calculate(operation,input) {
  if (operation === 'point') return checkpointFor(input,input.to);
  if (operation === 'plan') return planLedger(input);
  if (operation !== 'verify') throw new Error('알 수 없는 장부 연산');
  const comparison = compareBooks(input);
  const verified = verifyLedger(input, () => ({
    ...comparison, bank:{...comparison.bank}, annual:{...comparison.annual},
  }));
  const scope = verified.complete ? verifiedDuesWindow(input.inquiry,verified,comparison,input.annual,timestamp) : null;
  let classification;
  if (input.categories) {
    try {
      const rows = input.annual.values.map(row => [row[0],row[1],row[2],row[5]]);
      classification = {status:'matched',unclassified:auditLedgerCategories(rows,input.categoryPivot).rows};
    } catch (error) {classification = {status:'review_pending',reason:error.message};}
  }
  return {verified,scope,classification,comparison:{annual:{matches:comparison.annual.matches}}};
}
const lines = createInterface({input:process.stdin,terminal:false});
process.stdout.write('READY\n');
try {
  for await (const line of lines) {
    process.stdout.write(JSON.stringify(calculate(process.argv[2],JSON.parse(line))));
    break;
  }
} catch {
  process.stderr.write('장부 계산 입력 또는 검산 조건을 확인하세요.\n');
  process.exitCode = 65;
} finally {
  lines.close();
  process.stdin.destroy();
}
