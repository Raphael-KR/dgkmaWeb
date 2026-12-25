// Evaluated by functions.exec with its tool catalog and session storage.
function resolveLedgerSheetsLinkId() {
  const email = 'alumni.dkom@gmail.com';
  const metadataTool = ALL_TOOLS.find(tool =>
    tool.name === 'mcp__codex_apps__google_drive_get_spreadsheet_metadata');
  // The connector lists the available accounts as a JSON array in its tool declaration.
  const accountList = metadataTool?.description.match(/^[ \t]*\/\/[ \t]*\[[ \t]*\r?\n[\s\S]*?^[ \t]*\/\/[ \t]*\][ \t]*\r?$/m)?.[0];
  if (!accountList) throw new Error(`Google Drive 연결 목록을 확인할 수 없습니다 (도구 제공: ${Boolean(metadataTool)}).`);

  let accounts;
  try {
    accounts = JSON.parse(accountList.replace(/^[ \t]*\/\/[ \t]*/gm, ''));
  } catch {
    throw new Error('Google Drive 도구의 연결 목록이 JSON 배열 형식이 아닙니다.');
  }
  const matching = accounts.filter(account => String(account?.profile_email ?? '').toLowerCase() === email);
  if (matching.length !== 1) {
    throw new Error(`Google Drive 동문회 계정 ${email} 연결을 한 개로 확인해야 합니다 (일치: ${matching.length}개).`);
  }
  const linkId = matching[0].link_id;
  if (typeof linkId !== 'string' || !linkId.trim()) {
    throw new Error(`Google Drive 동문회 계정 ${email}에 사용할 연결 ID가 없습니다.`);
  }
  return linkId;
}

return async function run({phase, space, checkpoint, classifications, production = true, onboarding = false, dailyRequestId, target = 'sheets', requestId, confirmation}) {
  const root = '/Users/raphael/Playground/dgkmaWeb';
  const skill = '.agents/skills/dgkma-ibk-quick-ledger/scripts/';
  const quote = s => "'" + String(s).replaceAll("'", "'\\''") + "'";
  const scheduled = dailyRequestId !== undefined;
  if (target === 'development-db') {
    if (production !== false || onboarding !== false || checkpoint !== undefined ||
        !['db-preview','db-apply','db-verify'].includes(phase) || !/^[1-9]\d*$/.test(String(space)) ||
        (scheduled && (classifications !== undefined || requestId !== undefined))) {
      throw new Error('개발 기장은 보관한 조회 구간만 사용합니다.');
    }
    const cached = load('dgkma-quick-ledger-' + space + (scheduled ? '-' + dailyRequestId : ''));
    if (!cached?.inquiry?.complete || !cached.inquiry.throughCheckpoint) throw new Error('검산할 보관 구간이 없습니다.');
    const request = {
      requestId:scheduled ? dailyRequestId : requestId, channel:scheduled ? 'scheduled' : 'manual',
      actor:scheduled ? 'ibk-daily' : 'ibk-manual', reason:'confirmed-bank-window',
      operation:'post', inquiry:cached.inquiry,
      ...(!scheduled ? {classifications:classifications ?? cached.classifications ?? []} : {}),
    };
    return await calculate('development-posting',{target,mode:phase.slice(3),space:String(space),request,confirmation});
  }
  if (target !== 'sheets' || requestId !== undefined || confirmation !== undefined || String(phase).startsWith('db-'))
    throw new Error('기장 경로와 요청 단계를 확인하세요.');
  const recovering = phase === 'recover-zero';
  if (recovering && (!scheduled || space !== undefined)) throw new Error('예약 구간만 복구할 수 있습니다.');
  if (production !== true) throw new Error("운영 DB 검산이 필요합니다.");
  if (scheduled && (onboarding !== true || checkpoint !== undefined || classifications !== undefined ||
      !['prepare','submit','read','resume','recover-zero'].includes(phase))) {
    throw new Error('예약은 현재 은행 조회와 두 장부·개발·운영 DB 검산만 실행합니다.');
  }
  let account;
  async function calculate(operation, input) {
    const cli = operation === 'development-posting' ?
      (scheduled ? 'scripts/dgkma-automation-daily.mjs --development-posting' : 'scripts/lib/accounting-posting.mjs --manual') :
      quote(skill + 'ledger-compute.mjs') + ' ' + quote(operation);
    const cmd = 'stty -echo -icanon && exec node ' + cli;
    let process = await tools.exec_command({workdir:root,cmd,tty:true,max_output_tokens:32000,yield_time_ms:1000});
    let ready = process.output;
    while (process.session_id && !ready.includes('READY')) {
      process = await tools.write_stdin({session_id:process.session_id,chars:'',yield_time_ms:1000});
      ready += process.output;
    }
    if (!process.session_id || ready.trim() !== 'READY') throw new Error('Swift 계산기 준비 실패');
    process = await tools.write_stdin({session_id:process.session_id,chars:JSON.stringify(input) + '\n',max_output_tokens:32000});
    let output = process.output;
    while (process.session_id && process.exit_code == null) {
      process = await tools.write_stdin({session_id:process.session_id,chars:'',max_output_tokens:32000});
      output += process.output;
    }
    if (process.exit_code !== 0) throw new Error('Swift 계산 실패 · ' + operation);
    return JSON.parse(output);
  }
  const packet = (r, what) => {
    if (r.isError || !r.structuredContent) throw new Error(what + ' 요청 실패');
    return r.structuredContent;
  };
  // Back off only for the connector's explicit shared Sheets read quota.
  // Never repeat a bank submission, a spreadsheet write or a DB operation here.
  async function readSheet(fetch, label) {
    for (const delay of [0, 5000, 15000, 45000]) {
      if (delay) await new Promise(resolve => setTimeout(resolve,delay));
      const r = await fetch();
      if (!r.isError || !r.content?.some(part => part.text?.includes("shared read quota")))
        return packet(r,label);
    }
    throw new Error(label + ' 읽기 한도 초과');
  }
  const ranges = async (spreadsheet_id, sheet_name, range, value_render_option = 'UNFORMATTED_VALUE') =>
    (await readSheet(() => tools.mcp__codex_apps__google_drive_get_spreadsheet_range({
      link_id:account, spreadsheet_id, sheet_name, range, value_render_option,
    }), sheet_name + ' ' + range)).values ?? [];
  async function pivotYears(spreadsheet_id, layout) {
    const cells = (await readSheet(() => tools.mcp__codex_apps__google_drive_get_spreadsheet_cells({
      link_id:account, spreadsheet_id, cell_fields:'pivotTable',
      ranges:[layout.annualAnchor,layout.memberAnchor].map(cell => "'" + layout.title + "'!" + cell),
    }), '회비 피벗 필터')).sheets?.find(s => s.properties.sheetId === layout.sheetId);
    const visible = column => {
      const pivot = cells?.data?.find(d => d.startColumn === column)?.rowData?.[0]?.values?.[0]?.pivotTable;
      const filter = pivot?.filterSpecs?.find(f => f.columnOffsetIndex === 6)?.filterCriteria ?? pivot?.criteria?.[6];
      if (pivot?.source?.sheetId !== layout.sheetId || !Array.isArray(filter?.visibleValues)) {
        throw new Error('회비수입 피벗의 원본 범위와 귀속연도 필터를 확인하세요.');
      }
      return filter.visibleValues;
    };
    return {annual:visible(layout.annualStart),member:visible(layout.memberStart)};
  }
  async function readBooks(to) {
    const {bankSpreadsheetId,annualSpreadsheetId,bankSheetId,duesLayout,years} = await calculate('schema',{to});
    const [banks, annual] = await Promise.all([bankSpreadsheetId,annualSpreadsheetId].map(async spreadsheet_id =>
      (await readSheet(() => tools.mcp__codex_apps__google_drive_get_spreadsheet_metadata({
        spreadsheet_id,link_id:account,charts_only:true,
      }), '장부 메타데이터')).sheets.map(s => s.properties)));
    const b = banks.find(s => s.sheetId === bankSheetId);
    if (!b) throw new Error('기업은행 장부 탭을 확인하세요.');
    const tabs = years.map(({year,title,sheetId}) => {
      const matches = annual.filter(s => s.title === title);
      if (matches.length !== 1 || sheetId != null && matches[0].sheetId !== sheetId ||
          matches[0].gridProperties.columnCount < 14) throw new Error(year + ' 연도 장부 탭·UUID 열을 확인하세요.');
      return {...matches[0],year};
    });
    // Check the source before writing either ledger. A new tab alone is
    // insufficient if the dues projection still stops at the preceding year.
    if (!annual.some(s => s.title === duesLayout.title && s.sheetId === duesLayout.sheetId)) {
      throw new Error('회비수입 탭의 이름과 ID를 확인하세요.');
    }
    const projection = await ranges(annualSpreadsheetId,duesLayout.title,duesLayout.projectionAnchor,'FORMULA');
    const formula = String(projection[0]?.[0] ?? '').replaceAll('$','');
    for (const {title} of tabs) {
      if (!formula.startsWith('=') || !['B','G','N'].every(col => formula.includes("'" + title + "'!" + col))) {
        throw new Error(title + ' 장부의 거래·회비·UUID가 회비수입 수식에 연결됐는지 확인하세요.');
      }
    }
    const [bank,headers,pivots,annualBooks] = await Promise.all([
      ranges(bankSpreadsheetId, b.title, 'A4:M' + b.gridProperties.rowCount),
      ranges(bankSpreadsheetId, b.title, 'A2:A2'),
      pivotYears(annualSpreadsheetId,duesLayout),
      Promise.all(tabs.map(async ({sheetId,title,year,gridProperties}) => {
        const read = (range,mode) => ranges(annualSpreadsheetId,title,range,mode);
        const [[header,...values],head,settlement,opening] = await Promise.all([
          read('B3:' + (gridProperties.columnCount >= 15 ? 'O' : 'N') + gridProperties.rowCount),
          read('H1:H1'), read('J1:N30'), read('D4:D4','FORMULA'),
        ]);
        const totals = settlement.filter(row => row[0] === '총계');
        if (settlement[0]?.[3] !== '체크썸' || totals.length !== 1 ||
            !['구분','거래구분','건수','거래금액 합계'].every((v,i) => settlement[2]?.[i] === v)) {
          throw new Error(year + ' 결산표의 체크썸·피벗 헤더 또는 총계 위치를 확인하세요.');
        }
        return {year,title,sheetId,header,annual:{firstRow:4,values},
          annualGridRows:gridProperties.rowCount, annualHeading:head[0]?.[0],openingCell:opening[0]?.[0],
          settlement:{checksum:settlement[0][4],pivot:totals[0][3]},categoryPivot:settlement.slice(2)};
      })),
    ]);
    const footer = bank.findIndex(row => row[1] === '합계') + 4;
    if (footer < 4) throw new Error('기업은행 원장 합계 행을 확인하세요.');
    const [bankFooterFormulas] = await ranges(bankSpreadsheetId, b.title, 'A' + footer + ':M' + footer, 'FORMULA');
    return {bank:{firstRow:4,values:bank},annualBooks,pivots,bankTitle:b.title,bankHeader:headers[0]?.[0],bankFooterFormulas};
  }
  async function command(args, justification, max_output_tokens = 1800) {
    let r = await tools.exec_command({
      workdir:root, cmd:['node', ...args].map(quote).join(' '),
      max_output_tokens, yield_time_ms:1000, sandbox_permissions:'require_escalated', justification,
    });
    let output = r.output;
    while (r.session_id) {
      r = await tools.write_stdin({session_id:r.session_id, chars:'', yield_time_ms:1000, max_output_tokens});
      output += r.output;
    }
    r = {...r, output};
    if (r.exit_code !== 0) throw new Error(r.output.trim() || '실행 상태 ' + r.exit_code);
    if (r.output.startsWith('Warning: truncated')) throw new Error('실행 결과가 잘렸습니다. 같은 조회 결과를 다시 읽으세요.');
    return r.output;
  }
  // Local receipt operations do not require the browser/DB privileges used by command().
  async function dailyStep(action, evidence) {
    const args = ['node','scripts/ibk-daily-ledger.mjs',action,'--request',dailyRequestId];
    if (evidence) args.push('--evidence',JSON.stringify(evidence));
    const result = await tools.exec_command({workdir:root,cmd:args.map(quote).join(' '),max_output_tokens:500});
    if (result.exit_code !== 0) throw new Error('은행 예약 작업의 ' + action + ' 확인 실패');
    return JSON.parse(result.output);
  }
  const job = scheduled ? await dailyStep('context') : null;
  async function trace(step) {
    if (!scheduled) return;
    const args = ['node', skill+'check-progress.mjs',dailyRequestId,recovering?'recovery':'primary',step];
    // Failure to record a diagnostic must not interrupt the verification itself.
    try {
      const result = await tools.exec_command({workdir:root,cmd:args.map(quote).join(' '),max_output_tokens:80});
      if (result.exit_code !== 0) store('dgkma-check-log-failed',true);
    } catch { store('dgkma-check-log-failed',true); }
  }
  if (job?.status === 'verified') {
    const proof = JSON.parse(await command(['scripts/sync-dues-development.mjs','--production','--verify','--summary'],
      '기존 요청의 개발·운영 회비를 읽기 전용으로 재검산합니다.'));
    if (proof.status !== 'verified' || proof.remaining !== 0 || proof.memberYearDifferences !== 0)
      throw new Error('운영 DB 검산 미완료');
    return {complete:true,phase:'검산 완료', ...job};
  }
  if (recovering) space = job.space;
  if (job?.existingSubmissionAt && !['read','resume','recover-zero'].includes(phase)) {
    throw new Error('재개 요청은 기존 공간의 조회 결과만 읽을 수 있습니다.');
  }
  const cli = skill + 'inquiry.mjs';
  if (phase === 'prepare') {
    let reason = 'sheets_unavailable';
    let detail = 'command';
    try {
      account = resolveLedgerSheetsLinkId();
      const to = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul'}).format(new Date());
      const input = await readBooks(to);
      reason = 'books_unverified';
      const point = await calculate('point',{...input, checkpoint:scheduled ? job.checkpoint : checkpoint ?? load('dgkma-ibk-last-verified'),to});
      const freshness = scheduled ? ['--submitted-since',job.startedAt,'--request',dailyRequestId] : [];
      reason = 'bank_prepare_failed';
      const output = await command([cli,'prepare-verified','--checkpoint',JSON.stringify(point),'--replace-existing',...freshness], '검산 거래일부터 기업은행 빠른조회 화면을 준비합니다.');
      const prepared = JSON.parse(output);
      if (!scheduled) return prepared;
      detail = 'binding';
      await dailyStep('bind',{space:String(prepared.space),from:point});
      return {space:prepared.space,page:prepared.page,stage:prepared.stage};
    } catch (error) {
      if (scheduled) {
        const specific = /^(previous_submission_unresolved|previous_window_unverified|browser_user_control|bank_workspace_unavailable|bank_keyboard_error|bank_dialog)\b/.exec(error.message);
        if (specific) reason = specific[1];
        const args = ['node',skill+'inquiry-state.mjs',dailyRequestId,reason];
        if (reason === 'browser_user_control') args.push(/^browser_user_control (user|automation)\b/.exec(error.message)?.[1] ?? 'unknown');
        if (reason === 'bank_prepare_failed') {
          const message = String(error.message);
          if (/rejected by|denied by|approval.*(?:reject|denied)|심사.*거절/i.test(message)) detail = 'review_denied';
          else if (/operation not permitted|permission denied/i.test(message)) detail = 'permission_denied';
          else detail = /^bank_prepare_failed detail=([a-z_]{1,32})\b/.exec(message)?.[1] ?? detail;
          args.push(detail);
        }
        const saved = await tools.exec_command({workdir:root,cmd:args.map(quote).join(' '),max_output_tokens:100});
        if (saved.exit_code !== 0) throw new Error(reason+' · 준비 기록 저장 실패',{cause:error});
      }
      throw error;
    }
  }
  account = resolveLedgerSheetsLinkId();
  if (!['submit','read','resume','audit','recover-zero'].includes(phase)) throw new Error('지원하지 않는 단계입니다.');
  if (!/^[1-9]\d*$/.test(String(space))) throw new Error('은행 작업 공간 번호를 확인하세요.');
  if (scheduled && job.space !== String(space)) throw new Error('이번 예약에서 준비한 은행 작업 공간을 확인하세요.');
  const session = 'dgkma-quick-ledger-' + space + (scheduled ? '-' + dailyRequestId : '');
  let state;
  if (recovering) {
    const saved = await tools.exec_command({workdir:root,cmd:['node',skill+'zero-window.mjs',dailyRequestId].map(quote).join(' '),max_output_tokens:500});
    if (saved.exit_code !== 0) throw new Error('zero_window_unconfirmed');
    state = {inquiry:JSON.parse(saved.output),duesChanged:false};
  } else if (phase === 'resume' || phase === 'audit') state = load(session);
  else {
    const freshness = scheduled ? ['--submitted-since', job.startedAt] : [];
    const output = await command([cli, phase, '--space', String(space), '--ledger', ...freshness], '기업은행에서 검산 거래까지 입출금을 읽습니다.', 25000);
    const inquiry = JSON.parse(output);
    const previous = phase === 'read' ? load(session) : null;
    const sameResult = previous?.inquiry?.queriedAt && previous.inquiry.queriedAt === inquiry.queriedAt &&
      JSON.stringify(previous.inquiry.checkpoint) === JSON.stringify(inquiry.checkpoint);
    state = sameResult ? {...previous,inquiry} : {inquiry,duesChanged:false};
    store(session, state);
  }
  if (!state?.inquiry?.complete) throw new Error(JSON.stringify(state?.inquiry?.issues ?? ['보관된 조회 결과가 없습니다.']));
  const inquiry = state.inquiry;
  if (job?.existingSubmissionAt && inquiry.queriedAt !== job.existingSubmissionAt) {
    throw new Error('기존 조회 제출 시각과 수집한 결과의 시각이 다릅니다.');
  }
  const audit = phase === 'audit' || recovering;
  // If the bank append succeeded but the annual write failed, retain the
  // confirmed dues year and UUID for this same inquiry on resume.
  if (!scheduled && !audit) {
    if (classifications !== undefined) {
      state.classifications = classifications;
      store(session,state);
    }
    classifications = state.classifications;
  }
  const input = await readBooks(inquiry.to);
  const base = {...input,inquiry,checkpoint:inquiry.checkpoint};
  const plan = audit ? {added:{bank:0,annual:0},unclassified:[],bank:{requests:[]},annual:{requests:[]}} :
    await calculate('plan',{...base,classifications});
  state.duesChanged ||= plan.duesChanged;
  const locationKey = item => (item.year ?? item.at.slice(0,4)) + '!' + item.row;
  const pending = new Map((state.unclassified ?? []).map(item => [locationKey(item),item]));
  for (const item of plan.unclassified) pending.set(locationKey(item),item);
  state.unclassified = [...pending.values()];
  store(session, state);
  if (scheduled && !recovering) {
    await dailyStep('stage', {space:String(space), queriedAt:inquiry.queriedAt, from:inquiry.checkpoint, to:inquiry.last,
      newCount:inquiry.transactions.length - 1, bankAdded:plan.added.bank, annualAdded:plan.added.annual});
  }
  for (const part of [plan.bank, plan.annual]) {
    if (audit && part.requests.length) throw new Error('읽기 전용 검산 중 변경 요청 차단');
    if (part.requests.length) packet(await tools.mcp__codex_apps__google_drive_batch_update_spreadsheet({
      ...part, link_id:account,
    }), '장부 쓰기');
  }
  // The snapshot above was read after the bank inquiry. Refresh both books after any write.
  const wroteBooks = !audit && (plan.bank.requests.length > 0 || plan.annual.requests.length > 0);
  const updated = wroteBooks ? await readBooks(inquiry.to) : input;
  if (updated.annualBooks.some((tab,i) => tab.sheetId !== input.annualBooks[i].sheetId)) {
    throw new Error('검산 중 거래 장부 탭 ID가 변경되었습니다.');
  }
  const closingBooks = {...updated, inquiry, checkpoint:inquiry.checkpoint};
  await trace('books_started');
  let calculation;
  try {
    calculation = await calculate('verify',{...closingBooks, categories:!scheduled});
  } catch (error) {
    await trace('calculation_failed');
    throw error;
  }
  const {verified,comparison,scope,classification} = calculation;
  const summary = {...verified, added:plan.added, queriedAt:inquiry.queriedAt, unclassified:state.unclassified};
  if (!scheduled) summary.annualClassification = classification;
  if (!verified.complete) {
    await trace(!verified.matchesFooter ? 'footer_mismatch' :
      verified.totals?.difference !== 0 ? 'settlement_mismatch' :
      !verified.matched ? 'transaction_mismatch' : 'balance_mismatch');
    return scheduled ? {complete:false,phase:'장부 재검산 필요',stage:'window_staged',reason:'books_unverified'} : {...summary,phase:'장부 재검산 필요'};
  }
  if (recovering && (scope.newCount !== 0 || scope.entries.length || scope.unclassified.length ||
      verified.bank.matchedCount !== 1 || verified.annual.matchedCount !== 1)) throw new Error('zero_window_changed');
  let db, ledgerResult;
  await trace('books_verified');
  const flags = ['--production', audit ? '--verify' : '--apply'];
  try {
    db = await command(['scripts/sync-dues-development.mjs', ...flags,'--onboarding-scope', JSON.stringify(scope)],
      audit ? '기존 빠른조회 결과를 사용해 회원별 납부액·횟수와 전후 자격을 읽기 전용으로 검산합니다.' :
      '새 회비를 홈페이지 DB에 반영하고 납부액과 횟수를 검산합니다.', 10000);
    ledgerResult = JSON.parse(db.trim().split('\n').at(-1)).ledgerResult;
    if (!ledgerResult) throw new Error('검산 결과 파일 경로가 없습니다.');
  } catch (error) {
    const message = typeof error?.message === 'string' ? error.message : '회비 검산 실행 결과 미확인';
    await trace(message.includes('워크스페이스 연결') ? 'remote_unavailable' :
      message.includes('개발 원장 검산 차이') ? 'development_mismatch' :
      message.includes('운영 원장 검산 후 신규 안내 보류') ? 'assessment_pending' :
      message.includes('운영') ? 'production_unverified' : 'db_result_unconfirmed');
    if (message.includes('회비 검산: 운영 원장 검산 후 신규 안내 보류')) {
      return {complete:false, phase:'개발·운영 DB 검산 완료, 신규 안내 보류', retry:'resume'};
    }
    if (scheduled) return {complete:false,phase:'장부 검산 완료, 개발·운영 DB 검산 미완료',stage:'books_verified',reason:'development_unverified'};
    return {...summary, complete:false, phase:'장부 검산 완료, 홈페이지 DB 검산 미완료', dbError:message};
  }
  if (!audit) store('dgkma-ibk-last-verified', verified.checkpoint);
  const result = {...summary, phase:'검산 완료', newTransactions:inquiry.transactions.length - 1, db, ledgerResult};
  async function finishBrowser() {
    if (audit || state.finished) return {};
    try {
      const done = JSON.parse(await command([cli,'finish-ledger','--space',String(space),'--queried-at',inquiry.queriedAt],
        '검산이 끝난 기업은행 조회 창을 확인하고 정리합니다.'));
      if (done.finished) {
        store(session,{...state,finished:true});
        return {};
      }
    } catch { /* A cleanup error must not cause a new bank request. */ }
    return {browserStatus:'검산 완료. 조회 창 정리 확인 필요'};
  }
  if (onboarding) {
    await trace('db_verified');
    result.onboardingPlan = JSON.parse(await command(['scripts/rights-member-onboarding.mjs','plan',
      '--ledger-result',ledgerResult,'--summary',...(scheduled ? ['--kakao-mcp-only'] : [])],
    '검산 결과와 기존 미처리 명단으로 카카오톡 안내 계획을 준비합니다.'));
  }
  if (scheduled) {
    await trace('plan_created');
    const matched = comparison.annual.matches.filter(match => match.transaction > 1);
    const feeRows = scope.entries.flatMap(entry =>
      entry.feeRows.map(row => ({year:Number(entry.at.slice(0,4)),row})));
    const held = new Set(scope.unclassified.map(locationKey));
    const pending = new Map();
    for (const item of [...matched,...feeRows,...scope.unclassified]) {
      const {year,row} = item;
      const {annual} = updated.annualBooks.find(tab => tab.year === year);
      const cells = annual.values[row - annual.firstRow];
      if (!cells?.[5] || (cells[5] === '회비수입' && !cells[12]) || held.has(locationKey(item))) {
        pending.set(locationKey(item),{year,row});
      }
    }
    const locations = [...pending.values()].sort((a,b) => a.year-b.year || a.row-b.row);
    const unresolved = [...new Set(locations.map(item => item.row))].sort((a,b) => a-b);
    const proof = await dailyStep('finish', {planHash:result.onboardingPlan.approval, unclassifiedRows:unresolved,
      ...(inquiry.from.slice(0,4) !== inquiry.to.slice(0,4) && {unclassifiedLocations:locations})});
    return {complete:true,phase:'검산 완료',...proof,...await finishBrowser()};
  }
  return {...result,...await finishBrowser()};
};
