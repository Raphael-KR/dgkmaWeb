import { inquiryUrl, readAccountDetails } from './quick-inquiry.mjs';
import { parseGrid, report, won } from '../../dgkma-bank-ledger/scripts/ibk-transactions.mjs';

export async function formStatus(page) {
  const { accountNumber } = readAccountDetails();
  return page.evaluate(account => {
    const value = id => document.getElementById(id)?.value;
    const date = prefix => ['yy','mm','dd'].map(s => value(prefix + '_' + s)).join('-');
    return {
      accountMatches: value('in_cus_acn')?.replace(/[^0-9]/g,'') === account,
      all: document.getElementById('rdo_inq_dcd_01')?.checked === true,
      from: date('inqy_sttg_ymd'), to: date('inqy_eymd'),
      ready: value('acnt_pwd')?.length === 4 && value('rnno')?.length === 7,
    };
  }, accountNumber);
}

function matches(status, range) {
  return status.accountMatches && status.all && status.from === range.from && status.to === range.to;
}

export async function prepare(page, range) {
  await page.goto(inquiryUrl);
  await page.waitForSelector('#in_cus_acn', { state: 'visible' });
  if (await page.url() !== inquiryUrl) throw new Error('기업은행 빠른조회 주소를 확인하세요.');
  await page.fill('#in_cus_acn', readAccountDetails().accountNumber);
  const initial = await formStatus(page);
  if (!initial.all) await page.click('#rdo_inq_dcd_01');
  for (const [prefix, previous, requested] of [
    ['inqy_sttg_ymd', initial.from, range.from], ['inqy_eymd', initial.to, range.to],
  ]) {
    if (previous === requested) continue;
    const parts = requested.split('-');
    for (const [i, suffix] of ['yy','mm','dd'].entries()) {
      await page.selectOption('#' + prefix + '_' + suffix, parts[i]);
    }
  }
  if (!matches(await formStatus(page), range)) throw new Error('은행이 표시한 계좌·전체 입출금·조회기간을 확인하세요.');
  await page.click('#acnt_pwd', { label: '계좌비밀번호 키패드 열기' });
}

// Read rendered result data and ordinary navigation controls. No input or request payload is returned.
async function snapshotResult(page) {
  return page.evaluate(() => {
    const grid = document.getElementById('grid_area-table');
    const visible = el => !!el?.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
    const read = sel => grid && visible(grid) ? [...grid.querySelectorAll(sel)].map(row =>
      [...row.children].map(cell => (cell.innerText ?? cell.textContent ?? '').trim())) : [];
    const headers = read('.GMHeaderRow'), rows = read('.GMDataRow');
    const labelValue = names => {
      const label = [...document.querySelectorAll('th,td,dt')].find(el => visible(el) && names.includes(el.innerText.replace(/\s/g,'')));
      return label?.nextElementSibling?.innerText.trim() ?? null;
    };
    const current = labelValue(['현재잔액']), available = labelValue(['출금가능금액','출금가능액']);
    const resultText = grid?.innerText ?? '';
    const text = document.body.innerText;
    const explicitEmpty = /(?:조회(?:된|한|할)?\s*)?(?:거래\s*)?(?:내역|결과)(?:이|가|은|는)?\s*없습니다|거래가 없습니다/.test(resultText) ||
      (current !== null && /(?:조회된|조회할)\s*(?:거래)?\s*(?:내역|결과)(?:이|가)\s*없습니다/.test(text));
    const norm = s => String(s ?? '').replace(/\s/g,'');
    const heading = headers.find(h => h.some(v => /거래일[시자]/.test(norm(v))));
    const footer = rows.find(r => r.some(v => /^(전체합계|조회기간합계|총합계)$/.test(norm(v))));
    const totalDebit = heading?.findIndex(s => /^출금(금액|액)?$/.test(norm(s)));
    const totalCredit = heading?.findIndex(s => /^입금(금액|액)?$/.test(norm(s)));
    const subtotal = rows.find(r => r.some(v => /^(소계금액|페이지소계|페이지합계)$/.test(norm(v))));
    const amounts = r => r && totalDebit >= 0 && totalCredit >= 0 ? [r[totalDebit], r[totalCredit]] : null;
    const totals = amounts(footer), pageTotals = amounts(subtotal);
    const counts = [...text.matchAll(/(?:총|전체)\s*[:：]?\s*([\d,]+)\s*건/g)].map(m => Number(m[1].replaceAll(',','')));
    const pager = [...document.querySelectorAll('.paging,.pagination,[aria-label*="페이지 탐색"],[class*="page_navi"]')].find(visible);
    const controls = pager ? [...pager.querySelectorAll('a,button')] : [];
    const next = controls.find(el => visible(el) && /^(?:다음|다음\s*페이지|다음으로|다음\s*쪽|next(?: page)?)$/i.test((el.getAttribute('aria-label') || el.title || el.innerText).trim()));
    const active = pager?.querySelector('[aria-current="page"],strong,.active,.on');
    const pageNo = Number(active?.innerText.trim()) || null;
    const numeric = controls.filter(el => visible(el) && /^\d+$/.test(el.innerText.trim())).map(el=>Number(el.innerText.trim()));
    const nextEnabled = !!next && !next.matches(':disabled,[aria-disabled="true"],.disabled') && !next.parentElement?.matches('.disabled,[aria-disabled="true"]');
    // Whole-grid virtual scrolling without a displayed count needs separate evidence of complete capture.
    const virtualScroll = !!grid && [...grid.querySelectorAll('[class*="Body"]')].some(el => visible(el) &&
      el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(el).overflowY));
    return { headers, rows, current, available, explicitEmpty, totals, pageTotals,
      totalCount: counts.length && counts.every(n => n === counts[0]) ? counts[0] : null,
      pageNo, nextEnabled, unknownPager: !!pager && !nextEnabled && numeric.some(n => !pageNo || n > pageNo), virtualScroll };
  });
}

export async function checkSubmit(page, range) {
  if (await page.url() !== inquiryUrl) throw new Error('기업은행 빠른조회 입력 화면을 확인하세요.');
  const status = await formStatus(page);
  if (!matches(status, range) || !status.ready) throw new Error('조회기간·계좌·두 가상키보드의 입력 완료 여부를 확인하세요.');
  const existing = await snapshotResult(page);
  if (existing.rows.some(r => r.some(c => /\d{4}[-./]\d{1,2}[-./]\d{1,2}\s+\d{1,2}:/.test(c))) ||
      (existing.explicitEmpty && existing.current != null)) throw new Error('이미 은행 결과가 있습니다. read로 이어가세요.');
}

async function advance(page) {
  const actionable = await page.evaluate(() => {
    const pager = [...document.querySelectorAll('.paging,.pagination,[aria-label*="페이지 탐색"],[class*="page_navi"]')].find(el => el.getClientRects().length);
    const element = [...(pager?.querySelectorAll('a,button') ?? [])].find(el =>
      el.getClientRects().length && /^(?:다음|다음\s*페이지|다음으로|다음\s*쪽|next(?: page)?)$/i.test((el.getAttribute('aria-label') || el.title || el.innerText).trim()));
    if (!element || element.matches(':disabled,[aria-disabled="true"],.disabled') || element.parentElement?.matches('.disabled,[aria-disabled="true"]')) return false;
    element.click();
    return true;
  });
  return actionable;
}

export async function collect(page, range, queriedAt) {
  await page.waitForFunction(() => {
    const el = document.getElementById('grid_area-table');
    const text = document.body.innerText;
    return !!el?.getClientRects().length && (!!el.querySelector('.GMDataRow') || /조회된.*없습니다|거래내역이 없습니다/.test(text));
  }, undefined, { timeout: 15000 });
  const url = new URL(await page.url());
  if (url.origin !== new URL(inquiryUrl).origin || !url.pathname.startsWith('/uib/jsp/guest/qcs/')) throw new Error('기업은행 빠른조회 결과 화면을 확인하세요.');
  const state = await formStatus(page);
  if (state.from !== '--' && !matches(state, range)) throw new Error('현재 화면과 요청한 계좌·기간이 일치하지 않습니다.');
  const transactions = [], issues = [], seen = new Set();
  let first, pageData = await snapshotResult(page), unprovenScroll = false, count = null;
  for (;;) {
    if (!first && pageData.pageNo > 1) issues.push('결과 첫 페이지부터 조회해야 합니다.');
    const hasHeaders = pageData.headers.some(r => r.some(c => /거래일[시자]/.test(c.replace(/\s/g,''))));
    const rows = !hasHeaders && pageData.explicitEmpty && !pageData.rows.length ? [] : parseGrid(pageData.headers, pageData.rows);
    const signature = JSON.stringify([pageData.pageNo, rows.map(r => [r.at,r.debit,r.credit,r.balance])]);
    if (seen.has(signature)) { issues.push('페이지 이동 후 같은 결과가 반복됐습니다.'); break; }
    seen.add(signature);
    first ??= pageData;
    if (count == null) count = pageData.totalCount;
    else if (pageData.totalCount != null && count !== pageData.totalCount) issues.push('은행의 전체 건수가 조회 중 변경됐습니다.');
    transactions.push(...rows);
    const subtotalMatches = pageData.pageTotals != null &&
      won(pageData.pageTotals[0], {blankIsZero:true}) === rows.reduce((sum,r)=>sum+r.debit,0) &&
      won(pageData.pageTotals[1], {blankIsZero:true}) === rows.reduce((sum,r)=>sum+r.credit,0);
    if (pageData.pageTotals && !subtotalMatches) issues.push('화면 소계금액과 수집한 거래 합계가 다릅니다.');
    unprovenScroll ||= pageData.virtualScroll && !subtotalMatches;
    if (!pageData.nextEnabled) {
      if (pageData.unknownPager) issues.push('조회하지 않은 페이지가 있습니다.');
      break;
    }
    if (!await advance(page)) { issues.push('다음 페이지를 확인할 수 없습니다.'); break; }
    // Wait for new transaction rows rather than just a newly highlighted pager number.
    const previous = JSON.stringify(pageData.rows);
    try {
      await page.waitForFunction(before => {
        const grid = document.getElementById('grid_area-table');
        const cells = [...(grid?.querySelectorAll('.GMDataRow') ?? [])].map(r=>[...r.children].map(c=>(c.innerText ?? c.textContent ?? '').trim()));
        return cells.length > 0 && JSON.stringify(cells) !== before;
      }, previous, { timeout: 6000 });
    } catch { issues.push('다음 페이지의 거래행을 확인하지 못했습니다.'); break; }
    pageData = await snapshotResult(page);
  }
  if (unprovenScroll && count !== transactions.length) issues.push('스크롤 결과의 전체 거래 건수를 확인해야 합니다.');
  const cash = value => value == null ? null : won(value);
  return { ...report(range, transactions, { observedAt: new Date().toISOString(), issues, explicitEmpty: first?.explicitEmpty, totalCount: count,
    currentBalance: cash(first?.current), availableBalance: cash(first?.available), bankTotals: first?.totals ? { debit: cash(first.totals[0]), credit: cash(first.totals[1]) } : null }), queriedAt };
}
