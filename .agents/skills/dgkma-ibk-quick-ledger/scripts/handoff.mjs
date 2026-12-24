// Delegate only the bank tab bound to this day's request. No form data leaves Ego.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { inquiryUrl } from './quick-inquiry.mjs';

const root = fileURLToPath(new URL('../../../../local-backups/', import.meta.url));
const daily = root + 'rights-onboarding/ibk-daily/';
const read = path => JSON.parse(readFileSync(path,'utf8'));
const valid = value => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
function requireMatch(ok) { if (!ok) throw Error('handoff_unconfirmed'); }

export function handoff(requestId) {
  const date = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
  requireMatch(valid(requestId));
  const job = read(daily+date+'.json');
  const base = daily+requestId;
  const opening = read(base+'.opening.json');
  requireMatch(job.requestId === requestId && job.date === date && /^[1-9]\d*$/.test(opening.space));
  const file = root+'.ibk-quick-inquiry/'+opening.space+'.json';
  const saved = read(file);
  requireMatch(String(saved.space) === opening.space && saved.range.to === date &&
    valid(saved.guard) && /^p\d+$/.test(saved.page) &&
    JSON.stringify(saved.range.checkpoint) === JSON.stringify(opening.from) &&
    ![file+'.submitted',file+'.submitted.status.json',base+'.window.json',base+'.receipt.json',base+'.handoff.json'].some(x=>existsSync(x)));
  const args = {space:opening.space,page:saved.page,guard:saved.guard,url:inquiryUrl};
  const script = `
    const expected=${JSON.stringify(args)};
    const task=await useTaskSpace("동문회 기업은행 빠른조회");
    const pages=await task.pages(), p=pages[0];
    if(String(task.spaceId)!==expected.space || pages.length!==1 || p.label!==expected.page ||
       await p.url()!==expected.url || !await p.evaluate(id=>document.documentElement.dataset.dgkmaInquiryGuard===id &&
         !document.querySelector("#grid_area-table .GMDataRow"),expected.guard)) throw Error("handoff_unconfirmed");
    await task.handOff();
    console.log("IBK_HANDOFF_CONFIRMED");
  `;
  const result=spawnSync('ego-browser',['nodejs','-e',script],{encoding:'utf8',timeout:20000});
  requireMatch(result.status===0 && [result.stdout,result.stderr].some(s=>s.split(/\r?\n/).includes('IBK_HANDOFF_CONFIRMED')));
  writeFileSync(base+'.handoff.json',JSON.stringify({schema:'dgkma.ibk-handoff/1',requestId,
    startedAt:job.startedAt,at:new Date().toISOString(),space:opening.space,page:saved.page,
    guard:saved.guard,source:'automation',reason:'browser_user_control'}),{flag:'wx',mode:0o600});
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try { handoff(process.argv[2]); console.log('browser_user_control'); }
  catch { console.error('handoff_unconfirmed'); process.exitCode=1; }
}
