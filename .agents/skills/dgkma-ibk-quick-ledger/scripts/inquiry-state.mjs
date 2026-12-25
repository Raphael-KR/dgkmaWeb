// Archived records are local only. A space number may be reused after Ego restarts.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const backups = fileURLToPath(new URL('../../../../local-backups/', import.meta.url));
const daily = join(backups,'rights-onboarding','ibk-daily');
const day = date => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(date);
const json = file => JSON.parse(readFileSync(file,'utf8'));
const exactISO = t => typeof t === 'string' && Number.isFinite(Date.parse(t)) &&
  new Date(t).toISOString() === t;
const unresolved = () => { throw Error('previous_submission_unresolved'); };

// Use the recorded bank response, never a timeout or the mere absence of a table.
export function confirmedPriorError(saved, intent, status, to) {
  if (!exactISO(intent) || !saved?.range?.checkpoint || saved.range.to >= to ||
      day(new Date(intent)) !== saved.range.to || status?.schema !== 'dgkma.ibk-submit/1' ||
      String(saved.space) !== status.space || saved.page !== status.page ||
      status.submittedAt !== intent || status.stage !== 'bank_response_received' ||
      status.reason !== 'bank_keyboard_error' || ![1,2].includes(status.attempt) ||
      !Array.isArray(status.events)) return false;
  const last = status.events.at(-1);
  if (last?.stage !== status.stage || last.reason !== status.reason || last.attempt !== status.attempt ||
      !exactISO(last.at) || last.at < intent || day(new Date(last.at)) >= to) return false;
  return status.events.some(e => e.stage === 'submission_intent_recorded' &&
    e.attempt === last.attempt && e.reason === 'none' && exactISO(e.at) && e.at >= intent && e.at <= last.at) &&
    !status.events.some(e => e.stage === 'bank_result_read' || e.reason === 'result_collection_failed');
}

export function checkPriorWindow(saved) {
  const date = saved.range?.to;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) unresolved();
  const request = join(daily,date + '.json');
  if (!existsSync(request)) return;
  const job = json(request);
  if (job.date !== date || !/^[0-9a-f-]{36}$/.test(job.requestId)) unresolved();
  const base = join(daily,job.requestId);
  if (existsSync(base + '.window.json') && !existsSync(base + '.receipt.json'))
    throw Error('previous_window_unverified');
}

export function separatePriorError(file, saved, to, canRefresh) {
  const intentFile = file + '.submitted';
  const statusFile = intentFile + '.status.json';
  if (!existsSync(statusFile)) return false;
  const status = json(statusFile);
  if (status.reason !== 'bank_keyboard_error') return false;
  const intent = readFileSync(intentFile,'utf8').trim();
  if (day(new Date()) !== to || !confirmedPriorError(saved,intent,status,to)) unresolved();
  checkPriorWindow(saved);
  if (!canRefresh()) unresolved();
  const archive = file + '.' + Date.parse(intent) + '.bank-error';
  if (existsSync(archive) || JSON.stringify(json(file)) !== JSON.stringify(saved) ||
      readFileSync(intentFile,'utf8').trim() !== intent ||
      JSON.stringify(json(statusFile)) !== JSON.stringify(status)) unresolved();
  mkdirSync(archive,{mode:0o700});
  // Move the state last. A partial archive must block any fresh submit.
  renameSync(intentFile,join(archive,'submitted'));
  renameSync(statusFile,join(archive,'status.json'));
  renameSync(file,join(archive,'workspace.json'));
  return true;
}

const reasons = new Set(['previous_submission_unresolved','previous_window_unverified',
  'browser_user_control','bank_workspace_unavailable','bank_prepare_failed','bank_dialog','bank_keyboard_error',
  'sheets_unavailable','books_unverified']);

export function controlSource(ownership, space) {
  if (ownership === 'user') return 'user';
  if (ownership !== 'agentDelegatedToUser' || !/^[1-9]\d*$/.test(String(space))) return 'unknown';
  try {
    const saved = json(join(backups,'.ibk-quick-inquiry',space+'.json'));
    if (String(saved.space)!==String(space) || !/^[a-f0-9-]{36}$/.test(saved.guard ?? '') ||
        !/^\d{4}-\d{2}-\d{2}$/.test(saved.range.to)) return 'unknown';
    const job = json(join(daily,saved.range.to+'.json'));
    if (!/^[0-9a-f-]{36}$/.test(job.requestId) || job.date!==saved.range.to) return 'unknown';
    const h = json(join(daily,job.requestId+'.handoff.json'));
    if (h.schema==='dgkma.ibk-handoff/1' && h.requestId===job.requestId && h.source==='automation' &&
        h.reason==='browser_user_control' && exactISO(h.at) && exactISO(job.startedAt) &&
        h.startedAt===job.startedAt && h.at>=job.startedAt && day(new Date(h.at))===job.date &&
        h.space===String(space) && h.page===saved.page && h.guard===saved.guard) return 'automation';
  } catch { /* Missing evidence never authorizes reclaiming a tab. */ }
  return 'unknown';
}

function recordFailure(requestId,reason,source) {
  const now = new Date();
  const date = day(now);
  const job = json(join(daily,date+'.json'));
  if (job.schema !== 'dgkma.ibk-daily/1' || job.date !== date || job.requestId !== requestId ||
      !/^[0-9a-f-]{36}$/.test(requestId) || !exactISO(job.startedAt) ||
      day(new Date(job.startedAt)) !== date || Date.parse(job.startedAt) > now.getTime() ||
      !reasons.has(reason)) throw Error('invalid_prepare_evidence');
  const base = join(daily,requestId);
  if (['opening','window','receipt','prepare'].some(k=>existsSync(base+'.'+k+'.json'))) return;
  const record = {schema:'dgkma.ibk-prepare/1',requestId,startedAt:job.startedAt,
    at:now.toISOString(),stage:'request_reserved',reason};
  if (reason==='browser_user_control')
    record.controlSource = ['automation','user'].includes(source) ? source : 'unknown';
  if (reason==='bank_prepare_failed' && ['review_denied','command','binding','checkpoint',
      'workspace','workspace_state','screen_attach','missing_executable_or_file',
      'permission_denied','workspace_busy','ego_exit','ego_no_result'].includes(source))
    record.detail = source;
  writeFileSync(base+'.prepare.json',JSON.stringify(record),{mode:0o600,flag:'wx'});
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  recordFailure(process.argv[2],process.argv[3],process.argv[4]);
}
