// Local, read-only calculation entry point for the connector's in-memory snapshots.
import { createInterface } from 'node:readline';
import { annualLocation, ledgerSchema, physicalScope, prepareBooks } from './ledger-years.mjs';
import { checkpointFor, planLedger, verifyLedger } from './ledger-plan.mjs';
import { compareBooks } from '../../dgkma-bank-ledger/scripts/compare-ibk.mjs';
import { timestamp } from '../../dgkma-bank-ledger/scripts/ibk-transactions.mjs';
import { verifiedDuesWindow } from '../../../../scripts/lib/rights-ledger-window.mjs';
import { auditLedgerCategories } from '../../../../scripts/lib/ledger-classification.mjs';

function calculate(operation,input) {
  if (operation === 'schema') return ledgerSchema(input.to);
  if (operation === 'point') return checkpointFor(input,input.to);
  if (operation === 'plan') return planLedger(input);
  if (operation !== 'verify') throw new Error('알 수 없는 장부 연산');
  const prepared = prepareBooks(input);
  const comparison = compareBooks(prepared);
  const verified = verifyLedger(input, () => ({
    ...comparison, bank:{...comparison.bank}, annual:{...comparison.annual},
  }));
  const scope = verified.complete ? physicalScope(prepared,verifiedDuesWindow(input.inquiry,verified,comparison,prepared.annual,timestamp)) : null;
  let classification;
  if (input.categories) {
    try {
      const unclassified = (input.annualBooks ?? [input]).flatMap(tab => {
        const rows = tab.annual.values.map(row => [row[0],row[1],row[2],row[5]]);
        return auditLedgerCategories(rows,tab.categoryPivot).rows.map(item => ({...item,year:tab.year}));
      });
      classification = {status:'matched',unclassified};
    } catch (error) {classification = {status:'review_pending',reason:error.message};}
  }
  const matches = comparison.annual.matches.map(match => prepared.offsets
    ? {...match,...annualLocation(prepared,match.row)} : match);
  return {verified,scope,classification,comparison:{annual:{matches}}};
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
