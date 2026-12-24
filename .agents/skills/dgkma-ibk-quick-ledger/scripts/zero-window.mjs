import {readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath, URL} from 'node:url';
import process from 'node:process';
import console from 'node:console';

const root = fileURLToPath(new URL('../../../../local-backups/',import.meta.url));
const day = date => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(date);
const read = file => readFileSync(file,'utf8').trim();
const json = file => JSON.parse(read(file));
function requireEvidence(ok) {
  if (!ok) throw new Error('zero_window_unconfirmed');
}

// Only the original anchor survives a zero-delta run. No narratives are reconstructed.
export function zeroWindow(id,now = new Date()) {
  const date = day(now);
  const dir = join(root,'rights-onboarding','ibk-daily');
  const job = json(join(dir,date+'.json'));
  requireEvidence(job.schema === 'dgkma.ibk-daily/1' && job.date === date &&
    job.requestId === id && /^[0-9a-f-]{36}$/.test(id) && day(new Date(job.startedAt)) === date);
  const opening = json(join(dir,id+'.opening.json'));
  const w = json(join(dir,id+'.window.json'));
  requireEvidence(/^[1-9]\d*$/.test(opening.space) && w.newCount === 0 &&
    w.bankAdded === 0 && w.annualAdded === 0 && Date.parse(w.queriedAt) >= Date.parse(job.startedAt) &&
    Date.parse(w.queriedAt) <= now.getTime() && day(new Date(w.queriedAt)) === date);
  const file = join(root,'.ibk-quick-inquiry',opening.space+'.json');
  const state = json(file);
  const status = json(file+'.submitted.status.json');
  const {at,amount,balance} = w.from;
  const same = p => p?.at === at && p.amount === amount && p.balance === balance;
  requireEvidence(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(at) &&
    Number.isSafeInteger(amount) && amount !== 0 && Number.isSafeInteger(balance) &&
    same(opening.from) && same(w.to) && same(state.range.checkpoint) &&
    state.range.from === at.slice(0,10) && state.range.to === date &&
    String(state.space) === opening.space && /^p\d+$/.test(state.page) &&
    status.schema === 'dgkma.ibk-submit/1' && status.space === opening.space &&
    status.page === state.page && status.submittedAt === w.queriedAt &&
    read(file+'.submitted') === w.queriedAt && status.stage === 'bank_result_read' &&
    status.reason === 'none' && [1,2].includes(status.attempt));
  const last = status.events.at(-1);
  requireEvidence(last.stage === status.stage && last.reason === 'none' &&
    last.attempt === status.attempt && Date.parse(last.at) >= Date.parse(w.queriedAt) &&
    Date.parse(last.at) <= now.getTime());
  return {account:'기업', from:state.range.from, to:date, queriedAt:w.queriedAt,
    checkpoint:w.from,last:w.to,complete:true,throughCheckpoint:true,count:1,
    transactions:[{at,credit:Math.max(0,amount),debit:Math.max(0,-amount),balance}]};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(zeroWindow(process.argv[2]))); }
  catch { process.exitCode = 2; }
}
