import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { day, timestamp, won } from '../../dgkma-bank-ledger/scripts/ibk-transactions.mjs';
import { compareBooks, readWindows } from '../../dgkma-bank-ledger/scripts/compare-ibk.mjs';
import { checkpointFor, planLedger, verifyLedger } from './ledger-plan.mjs';
import { checkPriorWindow, controlSource, separatePriorError } from './inquiry-state.mjs';

const usage = 'inquiry.mjs prepare-ledger < books.json | prepare --from YYYY-MM-DD | submit/read --space N [--ledger] | plan-ledger/verify-ledger/ranges/compare < input.json';
const browserModule = new URL('./inquiry-page.mjs', import.meta.url).href;
const preparationModule = new URL('./inquiry-prepare.mjs', import.meta.url).href;
const submitModule = new URL('./submission.mjs', import.meta.url).href;
const stateDir = fileURLToPath(new URL('../../../../local-backups/.ibk-quick-inquiry/', import.meta.url));
const marker = 'IBK_RESULT ';

function ego(body, args) {
  const source = [
    'const opts=' + JSON.stringify(args) + ';',
    'const ui=await import(' + JSON.stringify(browserModule) + ');',
    'try {const result=await (async()=>{' + body + '})();console.log(' + JSON.stringify(marker) + '+JSON.stringify({result}));}',
    'catch(e){const message=String(e.message??"").split("\\n")[0].replace(/\\d[\\d-]{6,}\\d/g,"[비공개]").slice(0,210);',
    'console.log(' + JSON.stringify(marker) + '+JSON.stringify({error:message||"브라우저 상태 확인 필요"}));}',
  ].join('\n');
  const child = spawnSync('ego-browser', ['nodejs','-e',source], { encoding:'utf8', stdio:['ignore','pipe','pipe'], maxBuffer:64*1024*1024 });
  if (child.error || child.status !== 0) {
    if (child.stderr?.includes('Control of this task space is with the user')) {
      throw new Error('browser_user_control: Ego 작업 공간의 제어권이 사용자에게 있습니다.');
    }
    if (/PageDialogOpenedError|javascriptDialogOpening/.test(child.stderr ?? ''))
      throw new Error('bank_dialog');
    throw new Error('ego-browser 실행 상태 ' + (child.error?.code ?? child.status ?? child.signal) + '. 제출 뒤라면 read로 확인하세요.');
  }
  // The installed macOS CLI sends Node console output to stderr; other releases also use stdout.
  const line = [child.stdout, child.stderr].flatMap(stream => (stream ?? '').split('\n')).find(s => s.startsWith(marker));
  if (!line) throw new Error('ego-browser 결과가 누락됐습니다. stdout ' + child.stdout.length + '자, stderr ' + child.stderr.length + '자. 같은 작업 공간을 확인하세요.');
  const packet = JSON.parse(line.slice(marker.length));
  if (packet.error) throw new Error(packet.error);
  return packet.result;
}

const attach = [
  'const task=await useTaskSpace("동문회 기업은행 빠른조회");',
  'if(String(task.spaceId)!==String(opts.space))throw Error("bank_workspace_unavailable");',
  'const page=(await task.pages()).find(p=>p.label===opts.page);',
  'if(!page)throw Error("bank_workspace_unavailable");',
].join('');
const kstToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone:'Asia/Seoul' }).format(new Date());
const print = data => process.stdout.write(JSON.stringify(data) + '\n');

function archiveIntent(intent) {
  if (!existsSync(intent)) return;
  const when = Date.parse(readFileSync(intent,'utf8').trim());
  const statusFile = intent + '.status.json';
  if (existsSync(statusFile)) renameSync(statusFile,intent + '.' + when + '.status.json');
  unlinkSync(intent);
}

// Expose a fixed preparation phase without forwarding a browser error or its arguments.
let preparationPhase;
function main() {
  const {values,positionals} = parseArgs({ allowPositionals:true, options:{
    from:{type:'string'}, to:{type:'string'}, space:{type:'string'}, ledger:{type:'boolean'}, checkpoint:{type:'string'},
    'queried-at':{type:'string'}, request:{type:'string'},
    'replace-existing':{type:'boolean'}, 'submitted-since':{type:'string'}, help:{type:'boolean',short:'h'},
  }});
  const [action] = positionals;
  if (values.help || !action) { console.log(usage); return; }
  if (positionals.length !== 1) throw new Error(usage);
  if (action === 'ranges') { print(readWindows(JSON.parse(readFileSync(0, 'utf8')))); return; }
  if (action === 'compare') {
    const result = compareBooks(JSON.parse(readFileSync(0, 'utf8')));
    for (const book of [result.bank, result.annual]) {
      book.matchedCount = book.matches.length;
      book.firstMatchedRow = book.matches[0]?.row ?? null;
      book.lastMatchedRow = book.matches.at(-1)?.row ?? null;
      delete book.matches;
    }
    print(result); return;
  }
  if (values.ledger && process.stdout.isTTY) throw new Error('기장용 거래행은 로컬 처리기의 표준입력으로 연결하세요.');
  if (action === 'plan-ledger' || action === 'verify-ledger') {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    const result = action === 'plan-ledger' ? planLedger(input) : verifyLedger(input);
    print(result);
    if (action === 'verify-ledger' && !result.complete) process.exitCode = 1;
    return;
  }
  if (['prepare', 'prepare-ledger', 'prepare-verified'].includes(action)) {
    if (values.request) preparationPhase = 'checkpoint';
    const to = day(values.to ?? kstToday());
    if (action === 'prepare-ledger' && (values.from || values.to)) throw new Error('기장 모드는 조회일을 직접 지정하지 않습니다.');
    let checkpoint = null;
    if (action === 'prepare-ledger') checkpoint = checkpointFor(JSON.parse(readFileSync(0, 'utf8')), to);
    if (action === 'prepare-verified') {
      if (!values.checkpoint || values.from || values.to) throw new Error(usage);
      const point = JSON.parse(values.checkpoint);
      const at = timestamp(point.at);
      if (!at) throw new Error('검산 기준 거래일시를 확인하세요.');
      checkpoint = {at, amount:won(point.amount), balance:won(point.balance)};
    }
    const range = checkpoint ? {from:checkpoint.at.slice(0, 10), to, checkpoint} : {from:day(values.from), to};
    if (range.from > range.to) throw new Error('조회 시작일이 종료일보다 늦습니다.');
    if (values.request) preparationPhase = 'workspace';
    const ids = ego([
      'const name="동문회 기업은행 빠른조회";',
      'const entry=(await listTaskSpaces()).find(x=>x.name===name);',
      'if(entry&&entry.ownership!=="agent")return {ownership:entry.ownership,space:entry.id};',
      'const task=entry?await useTaskSpace(name):await createTaskSpace(name);',
      'const pages=await task.pages();if(pages.length!==1)throw Error("bank_workspace_unavailable");',
      'return {space:task.spaceId,page:pages[0].label};',
    ].join(''),{});
    if (Object.hasOwn(ids,"ownership")) throw Error("browser_user_control "+controlSource(ids.ownership,ids.space));
    if (values.request) preparationPhase = 'workspace_state';
    mkdirSync(stateDir,{recursive:true, mode:0o700});
    const stateFile = join(stateDir,String(ids.space) + '.json');
    const state = {...ids,range,guard:randomUUID()};
    if (existsSync(stateFile)) {
      const saved = JSON.parse(readFileSync(stateFile,'utf8'));
      const submitted = stateFile + '.submitted';
      const sameRange = JSON.stringify(saved.range) === JSON.stringify(range) && saved.page === ids.page;
      const since = values['submitted-since'];
      if (since !== undefined && !Number.isFinite(Date.parse(since))) throw new Error('예약 시작 시각을 확인하세요.');
      const recorded = since && existsSync(submitted) ? Date.parse(readFileSync(submitted,'utf8')) : null;
      if (recorded !== null && !Number.isFinite(recorded)) throw new Error('기존 조회 제출 시각을 확인할 수 없습니다.');
      const stale = recorded !== null && recorded < Date.parse(since);
      if (sameRange && !stale) {
        if (existsSync(submitted)) throw new Error('previous_submission_unresolved');
        print({...saved,stage:'existing-session'}); return;
      }
      if (!values['replace-existing'] || String(saved.space) !== String(ids.space)) {
        throw new Error('previous_submission_unresolved');
      }
      checkPriorWindow(saved);
      let separated = false;
      if (!existsSync(submitted)) {
        const clear = () => !existsSync(submitted) && !existsSync(submitted+'.status.json');
        if (!checkpoint || !saved.range.checkpoint || saved.range.to >= to || to !== kstToday() ||
            saved.page !== ids.page || !/^[a-f0-9-]{36}$/.test(saved.guard ?? '') || !clear() ||
            !ego(attach+'return await ui.untouchedPreparation(page,opts);',saved))
          throw Error('previous_submission_unresolved');
        checkPriorWindow(saved);
        const archive = stateFile+'.'+saved.guard+'.prepared';
        if (!clear() || existsSync(archive) || JSON.stringify(JSON.parse(readFileSync(stateFile,'utf8'))) !== JSON.stringify(saved))
          throw Error('previous_submission_unresolved');
        renameSync(stateFile,archive);
        separated = true;
      }
      const archived = separated || checkpoint && separatePriorError(stateFile,saved,to,() =>
        ego(attach + 'return await ui.canStartAfterPriorError(page);',state));
      if (!archived) {
        if (saved.page !== ids.page || !ego(attach + 'return await ui.completedResultPage(page,opts.range);',saved))
          throw new Error('previous_submission_unresolved');
        archiveIntent(submitted);
        unlinkSync(stateFile);
      }
    }
    writeFileSync(stateFile,JSON.stringify(state),{flag:'wx',mode:0o600});
    if (values.request) preparationPhase = 'screen_attach';
    try {
      ego(attach + 'const {prepareScreen}=await import(' + JSON.stringify(preparationModule) +
        ');return await prepareScreen(task,page,opts,listTaskSpaces);',
        {...state,requestId:values.request,startedAt:values['submitted-since']});
    } catch(error) {
      if (!existsSync(stateFile+'.submitted') && !existsSync(stateFile+'.submitted.status.json') &&
          existsSync(stateFile) && JSON.parse(readFileSync(stateFile,'utf8')).guard === state.guard)
        unlinkSync(stateFile);
      throw error;
    }
    print({...ids,range,stage:'keypad'}); return;
  }
  if (!['submit','read','finish-ledger'].includes(action) || !/^[1-9]\d*$/.test(values.space ?? '')) throw new Error(usage);
  const stateFile = join(stateDir,values.space + '.json');
  const state = JSON.parse(readFileSync(stateFile,'utf8'));
  if (String(state.space) !== values.space || !/^p\d+$/.test(state.page)) throw new Error('은행 작업 공간 식별자를 확인하세요.');
  const intent = stateFile + '.submitted';
  if (action === 'finish-ledger') {
    const when = values['queried-at'];
    if (!state.range.checkpoint || !Number.isFinite(Date.parse(when)) ||
        readFileSync(intent,'utf8').trim() !== when) throw Error('검산한 조회 시각을 확인하세요.');
    const statusFile = intent + '.status.json';
    if (existsSync(statusFile)) {
      const progress = JSON.parse(readFileSync(statusFile,'utf8'));
      if (progress.submittedAt !== when || progress.stage !== 'bank_result_read' ||
          progress.page !== state.page || progress.space !== values.space) throw Error('조회 상태가 변경됐습니다.');
    }
    ego(attach + 'if(!await ui.completedResultPage(page,opts.range))throw Error("조회 결과창을 확인하세요.");await task.finish({keep:[]});return true;',state);
    archiveIntent(intent);
    unlinkSync(stateFile);
    print({finished:true});
    return;
  }
  const submit = action === 'submit';
  if (values.ledger && !state.range.checkpoint) throw new Error('기장용 조회는 prepare-ledger에서 시작하세요.');
  if (submit && existsSync(intent)) throw new Error('조회 제출 기록이 있습니다. 같은 공간에서 read를 사용하세요.');
  const since = values['submitted-since'];
  if (since !== undefined) {
    const start = Date.parse(since);
    if (!values.ledger || !Number.isFinite(start) || state.range.to !== kstToday() || start > Date.now()) {
      throw new Error('예약 요청의 조회 기준일과 장부 범위를 확인하세요.');
    }
    if (!submit) {
      const recorded = existsSync(intent) ? Date.parse(readFileSync(intent,'utf8')) : NaN;
      if (!Number.isFinite(recorded) || recorded < start || recorded > Date.now()) {
        throw new Error('이번 예약에서 제출한 시각을 확인할 수 없습니다. 기존 결과를 당일 조회로 쓸 수 없습니다.');
      }
    }
  }
  const args = {...state,intent,submit,ledger:!!values.ledger};
  const result = ego(attach + [
    'await ui.ensureInquiryViewport(page);',
    'const {runInquiry}=await import(' + JSON.stringify(submitModule) + ');',
    'const result=await runInquiry(page,opts);',
    'if(opts.range.checkpoint)result.checkpoint=opts.range.checkpoint;',
    'if(!opts.ledger)delete result.transactions;return result;',
  ].join(''),args);
  if (result.complete && !values.ledger) {
    try {
      ego(attach+'await task.finish({keep:[]});return true;',state);
      archiveIntent(intent);
      unlinkSync(stateFile);
    } catch { result.browserStatus='결과 확인 완료. 작업 창 마무리 상태 확인 필요'; }
  }
  print(result);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) {
    const detail = error.code ?? error.message;
    if (preparationPhase && !/^(?:bank_|previous_|browser_user_control)/.test(error.message)) {
      const step = /\bENOENT\b/.test(detail) ? 'missing_executable_or_file'
        : /\b(?:EPERM|EACCES)\b/.test(detail) ? 'permission_denied'
        : /EGO_TASK_SPACE_NAME_IN_USE/.test(detail) ? 'workspace_busy'
        : /ego-browser 실행 상태/.test(detail) ? 'ego_exit'
        : /결과가 누락/.test(detail) ? 'ego_no_result' : preparationPhase;
      console.error('bank_prepare_failed detail=' + step);
    } else console.error(error.message);
    process.exitCode=1;
  }
}
