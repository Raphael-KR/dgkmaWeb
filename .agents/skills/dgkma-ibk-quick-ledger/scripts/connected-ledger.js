// Evaluated by functions.exec with its connected Sheets tools and session storage.
return async function run({phase, space, checkpoint, classifications, sheetsLinkId, production = false}) {
  const root = '/Users/raphael/Playground/dgkmaWeb';
  const skill = '.agents/skills/dgkma-ibk-quick-ledger/scripts/';
  const shared = '.agents/skills/dgkma-bank-ledger/scripts/';
  const account = sheetsLinkId;
  if (typeof account !== 'string' || !account.trim()) throw new Error('회계 장부의 Google Sheets 연결을 지정하세요.');
  const ids = ['1d9C3cMd_0MomQtF5cfAk-9doVKRxsy8OKiO1MqvYqA0', '1aStEZeCSHIUqS4W81umlW8B3pMCJpx-u5Oe_IHcD49k'];
  const quote = s => "'" + String(s).replaceAll("'", "'\\''") + "'";
  const readCode = async path => {
    const result = await tools.exec_command({workdir:root,cmd:'cat ' + quote(path),max_output_tokens:16000});
    if (result.exit_code !== 0 || result.output.startsWith('Warning: truncated')) throw new Error(path + ' 읽기 실패');
    return result.output.replace(/^import .*;\s*$/gm, '').replace(/^export /gm, '');
  };
  const code = await Promise.all([shared + 'ibk-transactions.mjs', shared + 'compare-ibk.mjs', skill + 'ledger-plan.mjs'].map(readCode));
  const {checkpointFor, planLedger, verifyLedger, timestamp} = new Function(
    code.join('\n') + '\nreturn {checkpointFor, planLedger, verifyLedger, timestamp};',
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
      ranges(ids[1], a.title, 'B4:N' + a.gridProperties.rowCount),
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
      openingBalance:annual[0]?.[2], settlement:{checksum:settlement[0][4],pivot:total[3]},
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
  const cli = skill + 'inquiry.mjs';
  if (phase === 'prepare') {
    const input = await readBooks();
    const to = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul'}).format(new Date());
    const point = checkpointFor({...input, checkpoint:checkpoint ?? load('dgkma-ibk-last-verified')}, to);
    const output = await command([cli,'prepare-verified','--checkpoint',JSON.stringify(point),'--replace-existing'], '검산 거래일부터 기업은행 빠른조회 화면을 준비합니다.');
    return JSON.parse(output);
  }
  if (!['submit','read','resume'].includes(phase)) throw new Error('prepare, submit, read, resume 중 하나를 사용하세요.');
  if (!/^[1-9]\d*$/.test(String(space))) throw new Error('은행 작업 공간 번호를 확인하세요.');
  const session = 'dgkma-quick-ledger-' + space;
  let state;
  if (phase === 'resume') state = load(session);
  else {
    const output = await command([cli, phase, '--space', String(space), '--ledger'], '기업은행에서 검산 거래까지 입출금을 읽습니다.', 25000);
    state = {inquiry:JSON.parse(output), duesChanged:false};
    store(session, state);
  }
  if (!state?.inquiry?.complete) throw new Error(JSON.stringify(state?.inquiry?.issues ?? ['보관된 조회 결과가 없습니다.']));
  const inquiry = state.inquiry;
  const input = await readBooks();
  const plan = planLedger({...input, inquiry, checkpoint:inquiry.checkpoint, classifications});
  state.duesChanged ||= plan.duesChanged;
  const pending = new Map((state.unclassified ?? []).map(item => [item.row,item]));
  for (const item of plan.unclassified) pending.set(item.row,item);
  state.unclassified = [...pending.values()];
  store(session, state);
  for (const part of [plan.bank, plan.annual]) {
    if (part.requests.length) packet(await tools.mcp__codex_apps__google_drive_batch_update_spreadsheet({
      ...part, link_id:account,
    }), '장부 쓰기');
  }
  const updated = await readBooks();
  const verified = verifyLedger({...updated, inquiry, checkpoint:inquiry.checkpoint});
  const summary = {...verified, added:plan.added, queriedAt:inquiry.queriedAt, unclassified:state.unclassified};
  if (!verified.complete) return {...summary, phase:'장부 재검산 필요'};
  store('dgkma-ibk-last-verified', verified.checkpoint);
  const confirmedDues = updated.annual.values.filter(r => r[5] === '회비수입' && r[7] === '기업' &&
    r[12] && timestamp(r[0]) >= inquiry.checkpoint.at);
  const newDues = confirmedDues.some(r => inquiry.transactions.slice(1).some(tx =>
    tx.at === timestamp(r[0]) && tx.credit - tx.debit === r[2] && tx.balance === r[3]));
  let db;
  if (state.duesChanged || newDues) {
    const flags = production ? ['--production','--apply'] : ['--apply'];
    try {
      db = await command(['scripts/sync-dues-development.mjs', ...flags], '새 회비를 홈페이지 DB에 반영하고 납부액과 횟수를 검산합니다.', 10000);
    } catch (error) {
      return {...summary, complete:false, phase:'장부 검산 완료, 홈페이지 DB 검산 미완료', dbError:error.message};
    }
  }
  return {...summary, phase:'검산 완료', newTransactions:inquiry.transactions.length - 1, db};
};
