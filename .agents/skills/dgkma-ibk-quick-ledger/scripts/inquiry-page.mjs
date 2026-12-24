import { ensureInquiryViewport, inquiryUrl, readAccountDetails } from './quick-inquiry.mjs';
export { ensureInquiryViewport };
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

async function openBusinessNumber(page) {
  await page.click('#rnno', { label: '사업자번호 키패드 열기' });
  const imageVisible = () => {
    const image = document.querySelector('#rnno_layout img[id="imgSingle"]');
    return image?.complete && image.naturalWidth > 0 && image.getBoundingClientRect().width > 0;
  };
  try {
    await page.waitForFunction(imageVisible, undefined, { timeout: 1200 });
  } catch (error) {
    if (!/timed out|timeout/i.test(error.message)) throw error;
    await page.click('#in_cus_acn', { label: '계좌 입력란 선택' });
    await page.click('#rnno', { label: '사업자번호 키패드 다시 열기' });
    await page.waitForFunction(imageVisible, undefined, { timeout: 4000 });
  }
}

export async function prepare(page, range) {
  if (await page.url() !== inquiryUrl) await page.goto(inquiryUrl);
  if (await page.url() !== inquiryUrl) throw new Error('기업은행 빠른조회 주소를 확인하세요.');
  await page.reload();
  await ensureInquiryViewport(page);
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
  if (range.checkpoint) {
    const id = await page.evaluate(() => {
      const match = [...document.querySelectorAll('select')].filter(s => [...s.options].some(o => o.text.trim() === '최근일부터'));
      return match.length === 1 ? match[0].id || match[0].name : '';
    });
    if (!/^[\w-]+$/.test(id)) throw new Error('은행 조회 정렬에서 최근일부터를 확인하세요.');
    await page.selectOption('select:is(#' + id + ',[name="' + id + '"])', {label:'최근일부터'});
  }
  await openBusinessNumber(page);
}

// Read rendered result data and ordinary navigation controls. No input or request payload is returned.
async function snapshotResult(page, scrollPosition = null) {
  return page.evaluate(async position => {
    const grid = document.getElementById('grid_area-table');
    const scrollbar = [...(grid?.querySelectorAll('div[onscroll]') ?? [])].find(el =>
      el.getAttribute('onscroll').includes('Scrolled') && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2);
    if (scrollbar && position != null) {
      scrollbar.scrollTop = position;
      scrollbar.dispatchEvent(new Event('scroll'));
      await new Promise(resolve => setTimeout(resolve, 200));
    }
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
    const transactionRowCount = rows.filter(row => row.some(value =>
      /\d{4}[-./]\d{1,2}[-./]\d{1,2}\s+\d{1,2}:\d{2}:\d{2}/.test(value))).length;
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
      pageNo, nextEnabled, unknownPager: !!pager && !nextEnabled && numeric.some(n => !pageNo || n > pageNo), virtualScroll,
      transactionRowCount,
      scroll: scrollbar ? { top: scrollbar.scrollTop, max: scrollbar.scrollHeight - scrollbar.clientHeight, height: scrollbar.clientHeight } : null };
  }, scrollPosition);
}

const rowKey = r => JSON.stringify([r.at, r.credit - r.debit, r.balance]);

async function throughCheckpoint(page, range, queriedAt) {
  const rows = [], issues = [];
  let data = await snapshotResult(page, 0);
  const first = data;
  const cash = value => value == null ? null : won(value);
  const target = JSON.stringify([range.checkpoint.at, range.checkpoint.amount, range.checkpoint.balance]);
  let found = false;
  if (data.pageNo > 1 || data.scroll?.top > 0) throw new Error('은행 결과의 첫 화면을 확인하세요.');
  for (;;) {
    const frame = data.explicitEmpty && !data.headers.length ? [] : parseGrid(data.headers, data.rows);
    let overlap = Math.min(rows.length, frame.length);
    while (overlap > 0 && !rows.slice(-overlap).every((row, i) => rowKey(row) === rowKey(frame[i]))) overlap--;
    for (const row of frame.slice(overlap)) {
      if (rows.length && rows.at(-1).at < row.at) throw new Error('은행 결과가 최근 거래부터 정렬되어 있는지 확인하세요.');
      rows.push(row);
      if (rowKey(row) === target) { found = true; break; }
      if (row.at < range.checkpoint.at) break;
    }
    if (found || rows.at(-1)?.at < range.checkpoint.at) break;
    if (data.scroll && data.scroll.top < data.scroll.max - 1) {
      const position = Math.min(data.scroll.max, data.scroll.top + Math.max(1, Math.floor(data.scroll.height / 2)));
      const next = await snapshotResult(page, position);
      if (!next.scroll || next.scroll.top <= data.scroll.top) throw new Error('은행 스크롤 위치가 전진하지 않았습니다.');
      data = next;
      continue;
    }
    if (!data.nextEnabled || !await advance(page)) break;
    const previous = JSON.stringify(data.rows);
    await page.waitForFunction(before => {
      const rows = [...document.querySelectorAll('#grid_area-table .GMDataRow')].map(r => [...r.children].map(c => c.innerText.trim()));
      return rows.length > 0 && JSON.stringify(rows) !== before;
    }, previous, {timeout: 6000});
    data = await snapshotResult(page, 0);
  }
  if (!found) issues.push('은행 조회에서 마지막 검산 거래가 확인되지 않았습니다.');
  const currentBalance = cash(first.current);
  if (currentBalance == null && !first.totals && !first.pageTotals) issues.push('은행 결과에서 잔액 또는 소계를 확인할 수 없습니다.');
  return {
    ...report(range, rows, { observedAt: new Date().toISOString(), issues, currentBalance, availableBalance: cash(first.available) }),
    throughCheckpoint: true, queriedAt,
  };
}

async function bankNotice(page) {
  return page.evaluate(() => {
    const notice = document.getElementById('n_attention2');
    if (!notice?.getClientRects().length || getComputedStyle(notice).visibility !== 'visible' ||
        !notice.innerText.includes('오류메시지')) return null;
    const code = notice.querySelector('#spErrCodePop')?.innerText.trim();
    if (code === 'ECBKEBK00219' && notice.innerText.includes('TouchEn Key')) return 'bank_keyboard_error';
    return 'bank_dialog';
  });
}

export async function canStartAfterPriorError(page) {
  const url = await page.url();
  if (url === 'about:blank' || url === 'chrome://new-tab-page/' || url === 'chrome://newtab/')
    return page.openedBy === 'agent';
  if (url !== inquiryUrl) return false;
  const notice = await bankNotice(page);
  if (notice && notice !== 'bank_keyboard_error') return false;
  return page.evaluate(() => !document.querySelector('#grid_area-table .GMDataRow') &&
    !/조회된.*없습니다|거래내역이 없습니다/.test(document.body.innerText));
}

export async function checkSubmit(page, range) {
  if (await page.url() !== inquiryUrl) throw new Error('기업은행 빠른조회 입력 화면을 확인하세요.');
  const notice = await bankNotice(page);
  if (notice) throw Error(notice);
  const status = await formStatus(page);
  if (!matches(status, range) || !status.ready) throw new Error('조회기간·계좌·두 가상키보드의 입력 완료 여부를 확인하세요.');
  const existing = await snapshotResult(page);
  if (existing.rows.some(r => r.some(c => /\d{4}[-./]\d{1,2}[-./]\d{1,2}\s+\d{1,2}:/.test(c))) ||
      (existing.explicitEmpty && existing.current != null)) throw new Error('이미 은행 결과가 있습니다. read로 이어가세요.');
}

export async function completedResultPage(page, range) {
  if (await page.url() !== inquiryUrl || !matches(await formStatus(page), range)) return false;
  return page.evaluate(({ from, to }) => {
    const text = document.getElementById('grid_area-table')?.innerText ?? '';
    const hasHeader = /거래일[시자]/.test(text) && /출금금액/.test(text) && /입금금액/.test(text);
    const times = [...text.matchAll(/\d{4}[-./]\d{1,2}[-./]\d{1,2}\s+\d{1,2}:\d{2}:\d{2}/g)].map(m => m[0]);
    const hasRangeTransaction = times.some(value => {
      const date = value.slice(0, 10).replaceAll('.', '-').replaceAll('/', '-');
      return date >= from && date <= to;
    });
    const empty = /조회된.*없습니다|거래내역이 없습니다/.test(document.body.innerText);
    return hasHeader && (hasRangeTransaction || empty);
  }, { from: range.from, to: range.to });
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

export async function collect(page, range, queriedAt, onResponse) {
  await page.waitForFunction(() => {
    const notice = document.getElementById('n_attention2');
    if (notice?.getClientRects().length && getComputedStyle(notice).visibility === 'visible' &&
        notice.innerText.includes('오류메시지')) return true;
    const el = document.getElementById('grid_area-table');
    if (!el?.getClientRects().length) return false;
    const hasTransaction = [...el.querySelectorAll('.GMDataRow')].some(row =>
      row.getClientRects().length && /\d{4}[-./]\d{1,2}[-./]\d{1,2}\s+\d{1,2}:\d{2}:\d{2}/.test(row.innerText));
    return hasTransaction || /조회된.*없습니다|거래내역이 없습니다/.test(document.body.innerText);
  }, undefined, { timeout: 15000 });
  const url = new URL(await page.url());
  if (url.origin !== new URL(inquiryUrl).origin || !url.pathname.startsWith('/uib/jsp/guest/qcs/')) throw new Error('기업은행 빠른조회 결과 화면을 확인하세요.');
  const state = await formStatus(page);
  if (state.from !== '--' && !matches(state, range)) throw new Error('현재 화면과 요청한 계좌·기간이 일치하지 않습니다.');
  const notice = await bankNotice(page);
  if (notice) throw Error(notice);
  onResponse?.();
  if (range.checkpoint) return throughCheckpoint(page, range, queriedAt);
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

// A document-local witness is lost on reload. It observes submission gestures only.
export async function watchPreparation(page, token) {
  return page.evaluate(id => {
    const flag = 'dgkmaInquiryGuard';
    const root = document.documentElement;
    const invalidate = () => { delete root.dataset[flag]; };
    window.addEventListener('submit', invalidate, true);
    window.addEventListener('pagehide', invalidate, true);
    window.addEventListener('keydown', e => { if (e.key === 'Enter') invalidate(); }, true);
    window.addEventListener('click', e => {
      const button = e.target.closest?.('a,button,input[type=submit]');
      if (button && (button.matches('a.btn_lay_etc,input[type=submit]') ||
        button.textContent.includes('조회'))) invalidate();
    }, true);
    root.dataset[flag] = id;
    return true;
  }, token);
}

export async function untouchedPreparation(page, saved) {
  if (!saved.guard || await page.url() !== inquiryUrl ||
      !matches(await formStatus(page), saved.range) || await bankNotice(page)) return false;
  return page.evaluate(id => document.documentElement.dataset.dgkmaInquiryGuard === id &&
    ['rnno','acnt_pwd'].every(key => document.getElementById(key)?.value === '') &&
    !document.querySelector('#grid_area-table .GMDataRow') &&
    !/조회된.*없습니다|거래내역이 없습니다/.test(document.body.innerText), saved.guard);
}
