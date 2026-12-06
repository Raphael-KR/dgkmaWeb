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

return async function run({phase, space, checkpoint, classifications, production = false, onboarding = false, dailyRequestId}) {
  const scheduled = dailyRequestId !== undefined;
  if (scheduled && (production !== false || onboarding !== true || checkpoint !== undefined || classifications !== undefined ||
      !['prepare','submit','read','resume'].includes(phase))) {
    throw new Error('예약은 현재 은행 조회와 두 장부·개발 DB 검산만 실행합니다.');
  }
  const root = '/Users/raphael/Playground/dgkmaWeb';
  const skill = '.agents/skills/dgkma-ibk-quick-ledger/scripts/';
  const shared = '.agents/skills/dgkma-bank-ledger/scripts/';
  const account = resolveLedgerSheetsLinkId();
  const ids = ['1d9C3cMd_0MomQtF5cfAk-9doVKRxsy8OKiO1MqvYqA0', '1aStEZeCSHIUqS4W81umlW8B3pMCJpx-u5Oe_IHcD49k'];
  const quote = s => "'" + String(s).replaceAll("'", "'\\''") + "'";
  const readCode = async path => {
    const result = await tools.exec_command({workdir:root,cmd:'cat ' + quote(path),max_output_tokens:16000});
    if (result.exit_code !== 0 || result.output.startsWith('Warning: truncated')) throw new Error(path + ' 읽기 실패');
    return result.output.replace(/^import .*;\s*$/gm, '').replace(/^export /gm, '');
  };
  const code = await Promise.all([shared + 'ibk-transactions.mjs', shared + 'compare-ibk.mjs', skill + 'ledger-plan.mjs', 'scripts/lib/rights-ledger-window.mjs', 'scripts/lib/ledger-classification.mjs'].map(readCode));
  const {checkpointFor, planLedger, verifyLedger, compareBooks, timestamp, verifiedDuesWindow, auditLedgerCategories} = new Function(
    code.join('\n') + '\nreturn {checkpointFor, planLedger, verifyLedger, compareBooks, timestamp, verifiedDuesWindow, auditLedgerCategories};',
  )();
  const bankSheet = 1769184386, annualSheet = 766788766;
  const packet = (r, what) => {
    if (r.isError || !r.structuredContent) throw new Error(what + ' 요청 실패');
    return r.structuredContent;
  };
  const ranges = async (spreadsheet_id, sheet_name, range, value_render_option = 'UNFORMATTED_VALUE') =>
    packet(await tools.mcp__codex_apps__google_drive_get_spreadsheet_range({
      link_id:account, spreadsheet_id, sheet_name, range, value_render_option,
    }), sheet_name + ' ' + range).values ?? [];
  async function readBooks() {
    const bound = await Promise.all(ids.map(async (spreadsheet_id, i) => {
      const info = packet(await tools.mcp__codex_apps__google_drive_get_spreadsheet_metadata({
        spreadsheet_id,link_id:account,charts_only:true,
      }), '장부 메타데이터');
      const sheet = info.sheets.find(s => s.properties.sheetId === [bankSheet,annualSheet][i])?.properties;
      if (!sheet) throw new Error('기장 대상 탭 ID가 변경되었습니다.');
      return sheet;
    }));
    const [b, a] = bound;
    const [bank, annual, headers, head, settlement] = await Promise.all([
      ranges(ids[0], b.title, 'A4:M' + b.gridProperties.rowCount),
      ranges(ids[1], a.title, 'B4:' + (a.gridProperties.columnCount >= 15 ? 'O' : 'N') + a.gridProperties.rowCount),
      ranges(ids[0], b.title, 'A2:A2'),
      ranges(ids[1], a.title, 'H1:H1'),
      ranges(ids[1], a.title, 'J1:N30'),
    ]);
    const total = settlement.find(row => row[0] === '총계');
    if (settlement[0]?.[3] !== '체크썸' || !total || settlement[2]?.[3] !== '거래금액 합계') {
      throw new Error('결산표의 체크썸·피벗 헤더 또는 총계 위치를 확인하세요.');
    }
    const footer = bank.findIndex(row => row[1] === '합계') + 4;
    if (footer < 4) throw new Error('기업은행 원장 합계 행을 확인하세요.');
    const [bankFooterFormulas] = await ranges(ids[0], b.title, 'A' + footer + ':M' + footer, 'FORMULA');
    return {
      bank:{firstRow:4, values:bank}, annual:{firstRow:4, values:annual},
      bankTitle:b.title, bankHeader:headers[0]?.[0], bankFooterFormulas,
      annualGridRows:a.gridProperties.rowCount, annualHeading:head[0]?.[0],
      openingBalance:annual[0]?.[2], settlement:{checksum:settlement[0][4],pivot:total[3]}, categoryPivot:settlement.slice(2),
    };
  }
  async function command(args, justification, max_output_tokens = 1800) {
    let r = await tools.exec_command({
      workdir:root, cmd:['node', ...args].map(quote).join(' '),
      max_output_tokens, yield_time_ms:1000, sandbox_permissions:'require_escalated', justification,
    });
    while (r.session_id) r = await tools.write_stdin({session_id:r.session_id, chars:'', yield_time_ms:1000, max_output_tokens});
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
  if (job?.status === 'verified') return {complete:true,phase:'검산 완료', ...job};
  if (job?.existingSubmissionAt && !['read','resume'].includes(phase)) {
    throw new Error('재개 요청은 기존 공간의 조회 결과만 읽을 수 있습니다.');
  }
  const cli = skill + 'inquiry.mjs';
  if (phase === 'prepare') {
    const input = await readBooks();
    const to = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul'}).format(new Date());
    const point = checkpointFor({...input, checkpoint:scheduled ? job.checkpoint : checkpoint ?? load('dgkma-ibk-last-verified')}, to);
    const freshness = scheduled ? ['--submitted-since',job.startedAt] : [];
    const output = await command([cli,'prepare-verified','--checkpoint',JSON.stringify(point),'--replace-existing',...freshness], '검산 거래일부터 기업은행 빠른조회 화면을 준비합니다.');
    const prepared = JSON.parse(output);
    if (!scheduled) return prepared;
    await dailyStep('bind',{space:String(prepared.space),from:point});
    return {space:prepared.space,page:prepared.page,stage:prepared.stage};
  }
  if (!['submit','read','resume','audit'].includes(phase)) throw new Error('prepare, submit, read, resume, audit 중 하나를 사용하세요.');
  if (!/^[1-9]\d*$/.test(String(space))) throw new Error('은행 작업 공간 번호를 확인하세요.');
  if (scheduled && job.space !== String(space)) throw new Error('이번 예약에서 준비한 은행 작업 공간을 확인하세요.');
  const session = 'dgkma-quick-ledger-' + space + (scheduled ? '-' + dailyRequestId : '');
  let state;
  if (phase === 'resume' || phase === 'audit') state = load(session);
  else {
    const freshness = scheduled ? ['--submitted-since', job.startedAt] : [];
    const output = await command([cli, phase, '--space', String(space), '--ledger', ...freshness], '기업은행에서 검산 거래까지 입출금을 읽습니다.', 25000);
    state = {inquiry:JSON.parse(output), duesChanged:false};
    store(session, state);
  }
  if (!state?.inquiry?.complete) throw new Error(JSON.stringify(state?.inquiry?.issues ?? ['보관된 조회 결과가 없습니다.']));
  const inquiry = state.inquiry;
  if (job?.existingSubmissionAt && inquiry.queriedAt !== job.existingSubmissionAt) {
    throw new Error('기존 조회 제출 시각과 수집한 결과의 시각이 다릅니다.');
  }
  const input = await readBooks();
  const audit = phase === 'audit';
  const plan = audit ? {added:{bank:0,annual:0},unclassified:[],bank:{requests:[]},annual:{requests:[]}} :
    planLedger({...input, inquiry, checkpoint:inquiry.checkpoint, classifications});
  state.duesChanged ||= plan.duesChanged;
  const pending = new Map((state.unclassified ?? []).map(item => [item.row,item]));
  for (const item of plan.unclassified) pending.set(item.row,item);
  state.unclassified = [...pending.values()];
  store(session, state);
  if (scheduled) {
    await dailyStep('stage', {space:String(space), queriedAt:inquiry.queriedAt, from:inquiry.checkpoint, to:inquiry.last,
      newCount:inquiry.transactions.length - 1, bankAdded:plan.added.bank, annualAdded:plan.added.annual});
  }
  for (const part of [plan.bank, plan.annual]) {
    if (part.requests.length) packet(await tools.mcp__codex_apps__google_drive_batch_update_spreadsheet({
      ...part, link_id:account,
    }), '장부 쓰기');
  }
  // The snapshot above was read after the bank inquiry. Refresh both books after any write.
  const wroteBooks = !audit && (plan.bank.requests.length > 0 || plan.annual.requests.length > 0);
  const updated = wroteBooks ? await readBooks() : input;
  const verified = verifyLedger({...updated, inquiry, checkpoint:inquiry.checkpoint,
    settlement:{...updated.settlement,opening:updated.openingBalance,closing:inquiry.last.balance}});
  const summary = {...verified, added:plan.added, queriedAt:inquiry.queriedAt, unclassified:state.unclassified};
  if (!scheduled) {
    try {
      const entries = updated.annual.values.map(row => [row[0],row[1],row[2],row[5]]);
      const categories = auditLedgerCategories(entries, updated.categoryPivot);
      summary.annualClassification = {status:'matched', unclassified:categories.rows};
    } catch (error) {
      summary.annualClassification = {status:'review_pending', reason:error.message};
    }
  }
  if (!verified.complete) return scheduled ? {complete:false,phase:'장부 재검산 필요'} : {...summary,phase:'장부 재검산 필요'};
  const comparison = compareBooks({...updated,inquiry,checkpoint:inquiry.checkpoint});
  const scope = verifiedDuesWindow(inquiry,verified,comparison,updated.annual,timestamp);
  let db, ledgerResult;
  if (state.duesChanged || scope.entries.length || onboarding) {
    const duesToSync = state.duesChanged || scope.entries.length;
    const flags = [...(production && duesToSync ? ['--production'] : []), audit || !duesToSync ? '--verify' : '--apply'];
    try {
      db = await command(['scripts/sync-dues-development.mjs', ...flags,'--onboarding-scope', JSON.stringify(scope)],
        audit ? '기존 빠른조회 결과를 사용해 회원별 납부액·횟수와 전후 자격을 읽기 전용으로 검산합니다.' :
        '새 회비를 홈페이지 DB에 반영하고 납부액과 횟수를 검산합니다.', 10000);
      ledgerResult = JSON.parse(db.trim().split('\n').at(-1)).ledgerResult;
      if (!ledgerResult) throw new Error('검산 결과 파일 경로가 없습니다.');
    } catch (error) {
      if (scheduled) return {complete:false,phase:'장부 검산 완료, 개발 DB 검산 미완료'};
      return {...summary, complete:false, phase:'장부 검산 완료, 홈페이지 DB 검산 미완료', dbError:error.message};
    }
  } else {
    const out = await command(['scripts/rights-member-onboarding.mjs','empty-ledger','--scope',JSON.stringify(scope)],
      '이번 검산에서 신규 회비 배분이 없음을 로컬에 기록합니다.');
    ledgerResult = JSON.parse(out).ledgerResult;
  }
  if (!audit) store('dgkma-ibk-last-verified', verified.checkpoint);
  const result = {...summary, phase:'검산 완료', newTransactions:inquiry.transactions.length - 1, db, ledgerResult};
  if (onboarding) {
    result.onboardingPlan = JSON.parse(await command(['scripts/rights-member-onboarding.mjs','plan',
      '--ledger-result',ledgerResult,'--summary',...(scheduled ? ['--kakao-mcp-only'] : [])],
    '검산 결과와 기존 미처리 명단으로 카카오톡 안내 계획을 준비합니다.'));
  }
  if (scheduled) {
    const matchedRows = comparison.annual.matches.filter(match => match.transaction > 1).map(match => match.row);
    const feeRows = scope.entries.flatMap(entry => entry.feeRows);
    const unresolved = [...new Set([...matchedRows, ...feeRows, ...scope.unclassified.map(item => item.row)])].filter(row => {
      const cells = updated.annual.values[row - updated.annual.firstRow];
      return !cells?.[5] || (cells[5] === '회비수입' && !cells[12]) || scope.unclassified.some(item => item.row === row);
    }).sort((a,b) => a-b);
    const proof = await dailyStep('finish', {planHash:result.onboardingPlan.approval, unclassifiedRows:unresolved});
    return {complete:true,phase:'검산 완료',...proof};
  }
  return result;
};
