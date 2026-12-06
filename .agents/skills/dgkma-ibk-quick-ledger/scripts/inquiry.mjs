import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { day, timestamp, won } from '../../dgkma-bank-ledger/scripts/ibk-transactions.mjs';
import { compareBooks, readWindows } from '../../dgkma-bank-ledger/scripts/compare-ibk.mjs';
import { checkpointFor, planLedger, verifyLedger } from './ledger-plan.mjs';

const usage = 'inquiry.mjs prepare-ledger < books.json | prepare --from YYYY-MM-DD | submit/read --space N [--ledger] | plan-ledger/verify-ledger/ranges/compare < input.json';
const browserModule = new URL('./inquiry-page.mjs', import.meta.url).href;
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
    throw new Error('ego-browser 실행 상태 ' + (child.error?.code ?? child.status ?? child.signal) + '. 제출 뒤라면 read로 확인하세요.');
  }
  // The installed macOS CLI sends Node console output to stderr; other releases also use stdout.
  const line = [child.stdout, child.stderr].flatMap(stream => (stream ?? '').split('\n')).find(s => s.startsWith(marker));
  if (!line) throw new Error('ego-browser 결과가 누락됐습니다. stdout ' + child.stdout.length + '자, stderr ' + child.stderr.length + '자. 같은 작업 공간을 확인하세요.');
  const packet = JSON.parse(line.slice(marker.length));
  if (packet.error) throw new Error(packet.error);
  return packet.result;
}

const attach = 'const task=await taskSpace(opts.space); const page=task.page(opts.page);';
const kstToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone:'Asia/Seoul' }).format(new Date());
const print = data => process.stdout.write(JSON.stringify(data) + '\n');

function main() {
  const {values,positionals} = parseArgs({ allowPositionals:true, options:{
    from:{type:'string'}, to:{type:'string'}, space:{type:'string'}, ledger:{type:'boolean'}, checkpoint:{type:'string'},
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
    const ids = ego('const task=await taskSpace("동문회 기업은행 빠른조회");const page=(await task.pages())[0];if(!page)throw Error("작업 공간의 기존 탭을 확인하세요.");return {space:task.spaceId,page:page.label};',{});
    mkdirSync(stateDir,{recursive:true, mode:0o700});
    const stateFile = join(stateDir,String(ids.space) + '.json');
    const state = {...ids,range};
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
        print({...saved,stage:'existing-session'}); return;
      }
      if (!values['replace-existing'] || saved.space !== ids.space || saved.page !== ids.page) {
        throw new Error('공간 ' + ids.space + '에 진행 중인 다른 조회가 있습니다. 기존 공간과 기간을 확인하세요.');
      }
      if (!existsSync(submitted)) throw new Error('이전 조회 제출 상태가 불명확해 같은 공간을 재사용할 수 없습니다.');
      const completed = ego(attach + 'return await ui.completedResultPage(page,opts.range);', saved);
      if (!completed) throw new Error('이전 조회 결과가 같은 공간에 정상 완료된 것을 확인하지 못했습니다. 기존 조회를 먼저 확인하세요.');
      unlinkSync(submitted);
      unlinkSync(stateFile);
    }
    writeFileSync(stateFile,JSON.stringify(state),{flag:'wx',mode:0o600});
    try { ego(attach + 'await ui.prepare(page,opts.range);return true;',state); }
    catch(error) { unlinkSync(stateFile); throw error; }
    print({...state,stage:'keypad'}); return;
  }
  if (!['submit','read'].includes(action) || !/^[1-9]\d*$/.test(values.space ?? '')) throw new Error(usage);
  const stateFile = join(stateDir,values.space + '.json');
  const state = JSON.parse(readFileSync(stateFile,'utf8'));
  if (String(state.space) !== values.space || !/^p\d+$/.test(state.page)) throw new Error('은행 작업 공간 식별자를 확인하세요.');
  const intent = stateFile + '.submitted';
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
    'const fs=await import("node:fs");',
    'if(opts.submit){await ui.checkSubmit(page,opts.range);',
    'fs.writeFileSync(opts.intent,new Date().toISOString(),{flag:"wx",mode:0o600});',
    'const receipt=await page.click(\'text="조회"\',{label:"일반회계 입출금 조회"});',
    'if(receipt?.dialog)throw Error("은행의 조회 안내창을 확인하세요. 다시 제출하지 마세요.");}',
    'const submittedAt=fs.existsSync(opts.intent)?fs.readFileSync(opts.intent,"utf8"):null;',
    'const result=await ui.collect(page,opts.range,submittedAt??new Date().toISOString());',
    'if(opts.range.checkpoint)result.checkpoint=opts.range.checkpoint;',
    'if(!opts.ledger)delete result.transactions;return result;',
  ].join(''),args);
  if (result.complete) {
    try {
      ego('const task=await taskSpace(opts.space);await task.finish({keep:[]});return true;',state);
      if (existsSync(intent)) unlinkSync(intent);
      unlinkSync(stateFile);
    } catch { result.browserStatus='결과 확인 완료. 작업 창 마무리 상태 확인 필요'; }
  }
  print(result);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode=1; }
}
