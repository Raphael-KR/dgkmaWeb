// Runs inside ego-browser's Node round. Only the existing tab and the local
// receipt are used. No page text, input values or request bodies are persisted.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { checkSubmit, collect } from './inquiry-page.mjs';

const buttonSelector = 'a.btn_lay_etc:text-is("조회")';

// Inspect the same target used for the native click. If the first hit test
// fails we may wait for the UI to settle before any pointer input is sent.
function buttonInPage(token) {
  const visible = n => n.getClientRects().length && getComputedStyle(n).visibility === 'visible'
    && Number(getComputedStyle(n).opacity) > 0;
  const buttons = [...document.querySelectorAll('a,button,input[type=button],input[type=submit]')]
    .filter(n => visible(n) && (n.innerText || n.value || '').trim() === '조회');
  const b = buttons[0];
  if (buttons.length !== 1 || !b.matches('a.btn_lay_etc') ||
      b.closest('[disabled],[aria-disabled=true],.disabled,[inert]') ||
      getComputedStyle(b).pointerEvents === 'none') return false;
  // The bank form has an independent scroll area. A valid button may sit
  // below its visible bottom even when it is inside the page viewport.
  let r = b.getBoundingClientRect();
  const scroller = b.closest('#scroll_area');
  const bounds = scroller?.getBoundingClientRect();
  if (bounds && (r.top < bounds.top || r.bottom > bounds.bottom)) {
    b.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
    r = b.getBoundingClientRect();
  }
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  if (r.width <= 0 || r.height <= 0 || !b.contains(document.elementFromPoint(x,y))) return false;
  if (!token) return true;
  const controller = new AbortController();
  const probe = {controller, clicked:false, down:false, origin:performance.timeOrigin,
    count:performance.eventCounts?.get('click'), resources:performance.getEntriesByType('resource').length};
  window[token] = probe;
  const options = {capture:true,passive:true,signal:controller.signal};
  window.addEventListener('pointerdown', e => { if (e.isTrusted) probe.down = true; }, options);
  window.addEventListener('click', e => {
    if (e.isTrusted && e.composedPath().includes(b)) probe.clicked = true;
  }, options);
  return true;
}

export async function readyButton(page, range) {
  await checkSubmit(page,range);
  return page.evaluate(buttonInPage,null);
}

async function stopProbe(page, token) {
  return page.evaluate(key => {
    const p = window[key];
    if (!p) return null;
    p.controller.abort();
    delete window[key];
    return { clicked:p.clicked, untouched:!p.clicked && !p.down &&
      performance.timeOrigin === p.origin && Number.isInteger(p.count) &&
      performance.eventCounts?.get('click') === p.count &&
      performance.getEntriesByType('resource').length === p.resources };
  }, token).catch(() => null);
}

function recorder(opts, submittedAt) {
  const file = opts.intent + '.status.json';
  const receipt = {schema:'dgkma.ibk-submit/1',space:String(opts.space),page:opts.page,
    submittedAt,attempt:1,events:[]};
  if (!opts.submit) {
    try {
      const saved = JSON.parse(readFileSync(file,'utf8'));
      if (saved.schema !== receipt.schema || saved.space !== receipt.space ||
          saved.page !== receipt.page || saved.submittedAt !== submittedAt) return null;
      Object.assign(receipt,saved);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      return null; // Legacy intent alone never proves a click.
    }
  }
  return {
    get stage() { return receipt.stage; },
    get reason() { return receipt.reason; },
    record(stage, reason = 'none', attempt = receipt.attempt) {
      const at = new Date().toISOString();
      Object.assign(receipt,{stage,reason,attempt});
      receipt.events.push({at,stage,reason,attempt});
      const temp = file + '.' + randomUUID();
      writeFileSync(temp,JSON.stringify(receipt),{flag:'wx',mode:0o600});
      renameSync(temp,file);
    },
  };
}

async function clickOnce(page, opts) {
  let log, submittedAt;
  let waited = false;
  for (let attempt = 1; attempt <= 2;) {
    await checkSubmit(page,opts.range);
    const token = '__ibkProbe_' + randomUUID();
    if (!await page.evaluate(buttonInPage,token)) {
      if (!waited) {
        waited = true;
        try { await page.waitForFunction(buttonInPage,null,{timeout:3500}); }
        catch { throw Error('button_not_ready'); }
        continue;
      }
      log?.record('button_checked','button_not_ready');
      throw Error('button_not_ready');
    }
    try {
      if (!log) {
        submittedAt = new Date().toISOString();
        writeFileSync(opts.intent,submittedAt,{flag:'wx',mode:0o600});
        log = recorder(opts,submittedAt);
      }
      log.record('button_checked','none',attempt);
      log.record('submission_intent_recorded');
    } catch (e) {
      await stopProbe(page,token);
      throw e;
    }
    let receipt, failure;
    try {
      receipt = await page.click(buttonSelector,{label:'일반회계 입출금 조회',timeout:8000});
    } catch (e) { failure = String(e.message); }
    if (receipt?.dialog || /dialog/i.test(failure ?? '')) {
      log.record('submission_intent_recorded','bank_dialog');
      throw Error('bank_dialog');
    }
    if (/user control|with the user/i.test(failure ?? '')) throw Error('browser_user_control');
    const probe = await stopProbe(page,token);
    if (probe?.clicked) {
      log.record('click_confirmed');
      return {log,submittedAt};
    }
    // A timeout, missing observer, or successful call without a verified
    // click is ambiguous. Never dispatch a second click in any of these cases.
    const notSent = probe?.untouched && failure &&
      !/timeout|timed out|user control|with the user|dialog/i.test(failure) &&
      /intercepts pointer events|not visible|not enabled|element is disabled|no element matches/i.test(failure);
    log.record('submission_intent_recorded',notSent?'click_not_sent':'click_unconfirmed');
    if (!notSent) return {log,submittedAt};
    if (attempt === 2) throw Error('click_not_sent');
    attempt++;
  }
  throw Error('button_not_ready');
}

export async function runInquiry(page,opts) {
  let submittedAt, log;
  if (opts.submit) ({submittedAt,log}=await clickOnce(page,opts));
  else {
    try { submittedAt=readFileSync(opts.intent,'utf8').trim(); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (submittedAt) log=recorder(opts,submittedAt);
    if (['bank_dialog','bank_keyboard_error','click_not_sent','button_not_ready'].includes(log?.reason)) throw Error(log.reason);
    if (log?.stage === 'button_checked') throw Error('submission_unconfirmed');
  }
  let responded = log?.stage === 'bank_response_received' || log?.stage === 'bank_result_read';
  try {
    const result = await collect(page,opts.range,submittedAt ?? new Date().toISOString(),()=>{
      responded=true;
      log?.record('bank_response_received');
    });
    log?.record(result.complete?'bank_result_read':'bank_response_received',
      result.complete?'none':'result_collection_failed');
    return result;
  } catch (error) {
    if (['bank_dialog','bank_keyboard_error'].includes(error.message)) {
      log?.record('bank_response_received',error.message);
      throw error;
    }
    const reason = responded ? 'result_collection_failed' :
      log?.stage === 'click_confirmed' ? 'bank_response_unconfirmed' :
      log?.reason === 'click_not_sent' ? 'click_not_sent' : 'click_unconfirmed';
    if (log) log.record(responded?'bank_response_received':log.stage,reason);
    if (/user control|with the user/i.test(error.message)) throw Error('browser_user_control',{cause:error});
    throw Error(reason,{cause:error});
  }
}
