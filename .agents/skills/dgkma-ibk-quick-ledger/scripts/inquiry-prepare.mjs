// Executed in the single Ego round that prepares the form. No submission API is called.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { inquiryUrl, ensureInquiryViewport } from './quick-inquiry.mjs';
import { bankNotice, configureInquiry, openBusinessNumber, watchPreparation } from './inquiry-page.mjs';

const backups = fileURLToPath(new URL('../../../../local-backups/', import.meta.url));
const daily = join(backups, 'rights-onboarding', 'ibk-daily');
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const emptyPage = url => ['about:blank', 'chrome://new-tab-page/', 'chrome://newtab/'].includes(url);
const transient = new Set(['ERR_NETWORK_CHANGED', 'ERR_CONNECTION_RESET',
  'ERR_CONNECTION_CLOSED', 'ERR_TIMED_OUT', 'ERR_CONNECTION_TIMED_OUT', 'ERR_NAME_NOT_RESOLVED']);

// Ego may only supply the dialog on the original navigation receipt. Retain no text.
function classifyDialog(dialog) {
  const type = ['alert','confirm','prompt','beforeunload'].includes(dialog?.type) ? dialog.type : 'unknown';
  const text = typeof dialog?.message === 'string' ? dialog.message : '';
  const category = /TouchEn|키보드\s*보안|보안\s*프로그램|보안모듈/i.test(text) ? 'security_module'
    : /서비스\s*점검|시스템\s*점검|정기\s*점검|이용\s*시간|영업시간/.test(text) ? 'service_hours'
    : /세션|중복\s*로그인|로그인\s*시간/.test(text) ? 'session'
    : /접근\s*(?:권한|차단|제한)|접속\s*(?:차단|제한)|비정상적인\s*접근/.test(text) ? 'access'
    : /네트워크|통신\s*오류|연결\s*실패/.test(text) ? 'connection' : 'unknown';
  return {type,category};
}

const classified = Symbol('classified native dialog');
function nativeNotice(dialog) {
  const error = Error('native_dialog');
  error[classified] = classifyDialog(dialog);
  return error;
}

function diagnosis(error) {
  const text = String(error?.name ?? '') + ' ' + String(error?.message ?? '');
  if (/browser_user_control|control of this task space is with the user/i.test(text))
    return 'browser_user_control';
  if (/bank_keyboard_error|ECBKEBK00219/.test(text)) return 'bank_keyboard_error';
  if (error?.dialog || /dialog|alert is open/i.test(text)) return 'bank_dialog';
  if (/bank_workspace_unavailable/.test(text)) return 'bank_workspace_unavailable';
  const code = text.match(/\bERR_[A-Z0-9_]+\b/)?.[0];
  if (transient.has(code)) return code;
  if (/timeout|timed out/i.test(text)) return 'timeout';
  if (/주소|unexpected_url/.test(text)) return 'unexpected_url';
  if (/계좌·전체 입출금|정렬/.test(text)) return 'form_mismatch';
  if (/previous_submission_unresolved/.test(text)) return 'previous_submission_unresolved';
  return 'bank_prepare_failed';
}

function stepsFor(opts) {
  const { requestId, startedAt, space, guard, range } = opts;
  const workspace = join(backups, '.ibk-quick-inquiry', String(space) + '.json');
  const base = requestId ? join(daily, requestId) : workspace + '.' + guard;
  const assertJob = () => {
    if (!requestId) return;
    const job = read(join(daily, range.to + '.json'));
    if (!/^[0-9a-f-]{36}$/.test(requestId) || job.requestId !== requestId ||
        job.startedAt !== startedAt || job.date !== range.to || job.schema !== 'dgkma.ibk-daily/1')
      throw Error('bank_workspace_unavailable');
  };
  assertJob();
  const file = base + '.prepare-steps.json';
  const trace = {schema:'dgkma.ibk-prepare-steps/1', requestId, startedAt, events:[]};
  const save = (step, attempt, result, reason = 'none', notice) => {
    const event = {at:new Date().toISOString(), step, attempt, result, reason};
    if (notice) event.notice = notice;
    trace.events.push(event);
    // An existing request's trail must never be reset by a new prepare call.
    const first = trace.events.length === 1;
    const dest = first ? file : file + '.' + randomUUID();
    writeFileSync(dest, JSON.stringify(trace), {mode:0o600, flag:'wx'});
    if (!first) renameSync(dest, file);
  };
  function unsubmitted() {
    assertJob();
    const current = read(workspace);
    return current.guard === guard && current.page === opts.page && String(current.space) === String(space) &&
      !existsSync(workspace + '.submitted') && !existsSync(workspace + '.submitted.status.json') &&
      (!requestId || !['opening','window','receipt','handoff','read-resume','prepare']
        .some(key => existsSync(base + '.' + key + '.json')));
  }
  return {save, unsubmitted};
}

// Never acknowledge a native dialog. Page navigation can throw before returning a receipt.
async function checkNotice(page, receipt) {
  if (receipt?.dialog) throw nativeNotice(receipt.dialog);
  const buffered = await page.events();
  const events = Array.isArray(buffered) ? buffered : buffered?.events;
  const opened = events?.find(e => e?.method === 'Page.javascriptDialogOpening');
  if (opened) throw nativeNotice(opened.params);
  if (await page.url() === inquiryUrl) {
    const warning = await bankNotice(page);
    if (warning) throw Error(warning === 'bank_dialog' ? 'inline_dialog' : warning);
    if (await page.evaluate(() => [...document.querySelectorAll('[role="alertdialog"],dialog[open]')]
      .some(el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible')))
      throw Error('inline_dialog');
  }
}

// Retry a transport failure only before any form changes, in the original document.
async function canRecover(task, page, opts, original, listSpaces, trail) {
  const owner = (await listSpaces()).find(x => String(x.id) === String(opts.space));
  if (owner && owner.ownership !== 'agent') throw Error('browser_user_control');
  if (!owner || owner.name !== task.name || page.openedBy !== 'agent' || !original.id) return false;
  const tabs = await task.pages();
  if (tabs.length !== 1 || tabs[0].label !== opts.page || tabs[0].targetId !== original.id ||
      await page.url() !== original.url || !trail.unsubmitted()) return false;
  await checkNotice(page);
  if (emptyPage(original.url)) return true;
  if (original.url !== inquiryUrl || !original.guarded) return false;
  return page.evaluate(key => document.documentElement.dataset.dgkmaInquiryGuard === key &&
    document.readyState === 'complete' &&
    ['rnno','acnt_pwd'].every(id => document.getElementById(id)?.value === '') &&
    !document.querySelector('#grid_area-table .GMDataRow, [role="alertdialog"]') &&
    !/조회된.*없습니다|거래내역이 없습니다|현재잔액|조회결과가 없습니다/.test(document.body.innerText), opts.guard);
}

export async function prepareScreen(task, page, opts, listSpaces) {
  const trail = stepsFor(opts);
  const check = receipt => checkNotice(page, receipt);
  let attempt = 1;
  async function run(step, work) {
    for (;;) {
      trail.save(step, attempt, 'started');
      const original = {id:page.targetId};
      try {
        const result = await work(original);
        trail.save(step, attempt, result ?? 'completed');
        return;
      } catch (error) {
        let reason = diagnosis(error);
        let detected = error;
        let retry = false;
        if (attempt === 1 && ['open','reload'].includes(step) && transient.has(reason)) {
          try {
            retry = await canRecover(task,page,opts,original,listSpaces,trail);
          } catch (verification) {
            const veto = diagnosis(verification);
            if (['bank_dialog','bank_keyboard_error','browser_user_control'].includes(veto)) {
              detected = verification;
              reason = veto;
            }
          }
        }
        const category = transient.has(reason) || ['form_mismatch','unexpected_url','timeout'].includes(reason)
          ? 'bank_prepare_failed' : reason;
        const detail = reason === 'bank_dialog' && detected?.message === 'inline_dialog' ? 'inline_dialog'
          : reason === 'bank_dialog' && (detected?.dialog || detected?.message === 'native_dialog' ||
              detected?.name === 'PageDialogOpenedError') ? 'native_dialog' : reason;
        const notice = detail === 'native_dialog' ? detected?.[classified] ?? classifyDialog(detected?.dialog) : undefined;
        try { trail.save(step, attempt, retry ? 'retry' : 'stopped', detail, notice); }
        catch { throw Error(category + ' step=' + step + ' reason=' + reason + ' trace_unavailable'); }
        if (!retry) throw Error(category + ' step=' + step + ' reason=' + reason + ' attempt=' + attempt,
          {cause:error});
        attempt++;
      }
    }
  }
  await run('open', async original => {
    await page.cdp('Page.enable');
    original.url = await page.url();
    if (original.url === inquiryUrl) {
      await check();
      return 'existing';
    }
    await check(await page.goto(inquiryUrl));
    if (await page.url() !== inquiryUrl) throw Error('unexpected_url');
  });
  await run('reload', async original => {
    await check();
    original.url = await page.url();
    if (original.url !== inquiryUrl) throw Error('unexpected_url');
    original.guarded = await watchPreparation(page, opts.guard);
    await check(await page.reload());
    if (await page.url() !== inquiryUrl) throw Error('unexpected_url');
    await ensureInquiryViewport(page);
    await page.waitForSelector('#in_cus_acn', { state:'visible' });
    await check();
  });
  await run('form', async () => {
    await configureInquiry(page,opts.range,check);
    await check();
  });
  await run('business_keypad', async () => {
    await openBusinessNumber(page,check);
    await check();
    await watchPreparation(page,opts.guard);
  });
  return true;
}
