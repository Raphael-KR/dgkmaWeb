// Diagnostic hints only. Never use these markers as accounting evidence.
import {constants, openSync, readFileSync, closeSync, fstatSync, writeSync} from 'node:fs';
import {fileURLToPath, URL} from 'node:url';
import process from 'node:process';
import {join} from 'node:path';

const steps = new Set([
  'books_started','calculation_failed','footer_mismatch','settlement_mismatch',
  'transaction_mismatch','balance_mismatch','books_verified','remote_unavailable',
  'development_mismatch','assessment_pending','production_unverified',
  'db_result_unconfirmed','db_verified','plan_created',
]);
const [id,mode,step] = process.argv.slice(2);
const dir = fileURLToPath(new URL('../../../../local-backups/rights-onboarding/ibk-daily/',import.meta.url));
const now = new Date();
const date = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(now);
const job = JSON.parse(readFileSync(join(dir,date+'.json'),'utf8'));
if (job.date !== date || id !== job.requestId || !/^[0-9a-f-]{36}$/.test(id) ||
    !['primary','recovery'].includes(mode) || !steps.has(step)) process.exit(64);
const fd = openSync(join(dir,id+'.checks.jsonl'),
  constants.O_WRONLY|constants.O_CREAT|constants.O_APPEND|constants.O_NOFOLLOW|constants.O_NONBLOCK,0o600);
try {
  const st = fstatSync(fd);
  if (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid() || (st.mode & 0o777) !== 0o600)
    throw new Error('invalid_check_log');
  writeSync(fd,JSON.stringify({at:now.toISOString(),mode,step})+'\n');
} finally { closeSync(fd); }
