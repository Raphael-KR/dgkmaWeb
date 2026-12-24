import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { codex } from "./automation-codex.mjs";
import { auditLedgerCategories } from "./ledger-classification.mjs";
import {
  annualSpreadsheetId as annualBook,
  bankSheetId,
  bankSpreadsheetId,
  resolveAnnualSheet,
} from "./dues-year-config.mjs";

export const accountingPage = "41e2225d9c4d81c09c9accbf9c91f965";

// One signed-in, read-only tool context. No model turn is started.
async function withAccountingReader(read) {
  const proc = spawn(codex, ["app-server", "--listen", "stdio://"], {
    stdio: ["pipe", "pipe", "ignore"],
    signal: AbortSignal.timeout(45_000),
  });
  let processError;
  proc.on("error", (error) => {
    processError = error;
  });
  proc.stdin.on("error", (error) => {
    processError = error;
  });
  const lines = createInterface({ input: proc.stdout, crlfDelay: Infinity });
  const replies = lines[Symbol.asyncIterator]();
  let sequence = 0;
  function send(message) {
    proc.stdin.write(JSON.stringify(message) + "\n");
  }
  async function request(method, params) {
    const id = ++sequence;
    send({ id, method, params });
    for (;;) {
      const { value, done } = await replies.next();
      if (done)
        throw new Error(
          processError?.name === "AbortError" ? "notion_read_timeout" : "notion_reader_closed",
        );
      const reply = JSON.parse(value);
      if (reply.method && reply.id !== undefined) throw new Error("notion_interaction_required");
      if (reply.id !== id) continue;
      if (reply.error) throw new Error("notion_rpc_failed", { cause: reply.error.code });
      return reply.result;
    }
  }
  try {
    await request("initialize", {
      clientInfo: { name: "dgkma_ledger_review", version: "1" },
      capabilities: { experimentalApi: true },
    });
    send({ method: "initialized" });
    const context = await request("thread/start", {
      ephemeral: true,
      cwd: process.cwd(),
      sandbox: "read-only",
      approvalPolicy: "on-request",
    });
    if (!context?.thread?.id) throw new Error("notion_context_unavailable");
    async function tool(name, args) {
      const result = await request("mcpServer/tool/call", {
        threadId: context.thread.id,
        server: "codex_apps",
        tool: name,
        arguments: args,
      });
      if (!result || result.isError) throw new Error("review_source_unavailable");
      return (
        result.structuredContent ??
        JSON.parse(result.content?.find((part) => part.type === "text")?.text ?? "null")
      );
    }
    return await read(request, tool);
  } finally {
    lines.close();
    proc.stdin.end();
    proc.kill();
  }
}

async function fetchPage(tool) {
  const page = await tool("notion.fetch", { id: accountingPage, instructions_version: "0.0.6" });
  if (page?.id?.replaceAll("-", "") !== accountingPage) throw new Error("notion_page_mismatch");
  return page;
}

export function fetchAccountingChecklist() {
  return withAccountingReader((_request, tool) => fetchPage(tool));
}

function gridValues(grid, column, start = 2) {
  const blocks = grid.filter(
    (block) => block.startRow === start && (block.startColumn ?? 0) === column,
  );
  if (blocks.length !== 1 || !Array.isArray(blocks[0].rowData))
    throw new Error("ledger_grid_missing");
  return blocks[0].rowData.map((row) =>
    (row.values ?? []).map(({ effectiveValue: v }) => {
      if (v?.errorValue) throw new Error("ledger_cell_error");
      return v?.numberValue ?? v?.stringValue ?? null;
    }),
  );
}

function withLedgerReader(read) {
  return withAccountingReader(async (request, tool) => {
    const name = "google_drive.get_spreadsheet_cells";
    let cursor, definition;
    do {
      const catalog = await request("mcpServerStatus/list", { limit: 100, detail: "full", cursor });
      definition = catalog.data.find((server) => server.name === "codex_apps")?.tools?.[name];
      cursor = catalog.nextCursor;
    } while (!definition && cursor);
    const description = definition?.inputSchema?.properties?.link_id?.description ?? "";
    const list = description.match(/\n(\[\s*\{[\s\S]+\}\s*\])\s*$/);
    const accounts = list
      ? JSON.parse(list[1]).filter((a) => a.profile_email === "alumni.dkom@gmail.com")
      : [];
    if (accounts.length !== 1 || !accounts[0].link_id)
      throw new Error("ledger_account_unconfirmed");
    return read(tool, accounts[0].link_id, name);
  });
}

// Read only the two workbooks. The IBK tab title changes with the last transaction.
export function fetchReviewBooks(years) {
  return withLedgerReader(async (tool, linkId, name) => {
    const meta = await tool("google_drive.get_spreadsheet_metadata", {
      spreadsheet_id: bankSpreadsheetId,
      link_id: linkId,
      charts_only: true,
    });
    const tabs = meta.sheets.filter((s) => s.properties.sheetId === bankSheetId);
    if (tabs.length !== 1) throw new Error("bank_tab_unconfirmed");
    async function cells(id, title, range, sheetId) {
      const result = await tool(name, {
        spreadsheet_id: id,
        link_id: linkId,
        ranges: ["'" + title.replaceAll("'", "''") + "'!" + range],
        cell_fields: "effectiveValue",
      });
      if (
        result.spreadsheetId !== id ||
        result.sheets.length !== 1 ||
        result.sheets[0].properties.title !== title ||
        result.sheets[0].properties.sheetId !==
          (sheetId ?? resolveAnnualSheet(result.sheets, title).sheetId)
      )
        throw new Error("ledger_sheet_mismatch");
      return result.sheets[0].data;
    }
    const raw = await cells(bankSpreadsheetId, tabs[0].properties.title, "A4:J", bankSheetId);
    const books = new Map();
    for (const year of years) {
      const data = await cells(annualBook, String(year), "B3:N");
      const grid = gridValues(data, 1);
      const values = grid.slice(1);
      auditLedgerCategories(
        values.map((r) => [r[0], r[1], r[2], r[5]]),
        grid.map((r) => r.slice(8, 12)),
      );
      books.set(year, { firstRow: 4, values, year });
    }
    return { bank: { firstRow: 4, values: gridValues(raw, 0, 3) }, books };
  });
}

export function fetchAccountingSources(year) {
  if (!/^20\d\d$/.test(year)) throw new Error("invalid_review_year");
  return withLedgerReader(async (tool, linkId, name) => {
    const result = await tool(name, {
      spreadsheet_id: annualBook,
      link_id: linkId,
      ranges: ["B3:D", "G3:G", "J3:M"].map((r) => "'" + year + "'!" + r),
      cell_fields: "effectiveValue",
    });
    const sheet = result?.sheets?.[0];
    if (
      result?.spreadsheetId !== annualBook ||
      result.sheets.length !== 1 ||
      resolveAnnualSheet(result.sheets, year).sheetId !== sheet.properties.sheetId
    ) {
      throw new Error("ledger_sheet_mismatch");
    }
    const amounts = gridValues(sheet.data, 1),
      categories = gridValues(sheet.data, 6);
    if (amounts[0]?.join("|") !== "거래일시|구분|거래금액" || categories[0]?.[0] !== "거래구분") {
      throw new Error("ledger_columns_changed");
    }
    const entries = amounts.slice(1).map((r, i) => [r[0], r[1], r[2], categories[i + 1]?.[0]]);
    const audit = auditLedgerCategories(entries, gridValues(sheet.data, 9));
    return { page: await fetchPage(tool), audit, sheetId: sheet.properties.sheetId };
  });
}
