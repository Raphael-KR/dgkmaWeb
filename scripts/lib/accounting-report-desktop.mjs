// Runs inside Codex Desktop. Only the signed Mac command and native thread tools are needed.
export default async function deliver(tools, threadId, startedAt) {
  const {
    exec_command: run,
    write_stdin: poll,
    mcp__codex_app__read_thread: read,
    mcp__codex_app__send_message_to_thread: send,
  } = tools;
  const app = '"$HOME/Applications/동국한의동문회 자동화.app/Contents/MacOS/DGKMAAutomation"';
  const validId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  if (
    !validId.test(threadId) ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(startedAt) ||
    ![run, poll, read, send].every((fn) => typeof fn === "function")
  )
    return { state: "no_host" };
  async function request(args) {
    let result = await run({ cmd: app + " --native-report " + args, yield_time_ms: 10000 });
    let output = result.output;
    while (result.session_id) {
      result = await poll({ session_id: result.session_id, chars: "", yield_time_ms: 30000 });
      output += result.output;
    }
    if (result.exit_code !== 0) throw new Error("native_report_blocked");
    return JSON.parse(output);
  }
  async function view(includeOutputs) {
    const raw = await read({
      hostId: "local",
      threadId,
      turnLimit: 1,
      itemLimit: 14,
      includeOutputs,
      maxOutputCharsPerItem: includeOutputs ? 4000 : 100,
    });
    const page = JSON.parse(raw.content[0].text);
    const turn = page.turns[0];
    if (page.thread.id !== threadId || !turn?.id) throw new Error("unexpected_thread");
    return turn;
  }
  // A queued wake-up already occupies the recipient turn. Never steer a different turn.
  const current = await view(false);
  if (current.status !== "inProgress") return { state: "not_active" };
  const job = await request("pickup " + startedAt);
  if (job.state !== "ready") return { state: job.state };
  if (job.threadId !== threadId || job.startedAt !== startedAt)
    return { state: "different_target" };
  const latest = await view(false);
  if (latest.id !== current.id || latest.status !== "inProgress") return { state: "turn_changed" };
  const { state, args } = await request("claim " + job.startedAt + " " + threadId);
  if (
    state !== "claimed" ||
    args?.threadId !== threadId ||
    args.hostId !== "local" ||
    !args.prompt?.includes("시작 시각(ISO) " + job.startedAt + ".")
  )
    throw new Error("claim_unconfirmed");
  // No retry on timeout, malformed response or lost acknowledgement.
  let acknowledged = false;
  try {
    const raw = await send({ hostId: "local", threadId, prompt: args.prompt });
    const receipt = JSON.parse(raw.content[0].text);
    acknowledged = !raw.isError && receipt.threadId === threadId && receipt.turnId === current.id;
  } catch {
    /* The target event is authoritative even if the response was lost. */
  }
  const expected = `<codex_delegation>\n  <source_thread_id>${threadId}</source_thread_id>\n  <input>${args.prompt}</input>\n</codex_delegation>`;
  const result = { startedAt: job.startedAt, acknowledged };
  const turn = await view(true);
  if (
    turn.id === current.id &&
    turn.items.some(
      (i) =>
        i.type === "functionCallOutput" &&
        i.name === "send_message_to_thread" &&
        i.namespace === "codex_app" &&
        !i.output?.truncated &&
        i.output?.text === expected,
    )
  )
    return { ...result, state: "received" };
  return { ...result, state: acknowledged ? "accepted" : "delivery_unconfirmed" };
}
