// Keep both displayed values out of the general ledger and of every report.
// Only the development import below binds them to SQL parameters.
function display(cell) {
  if (cell?.effectiveValue?.errorValue) throw new Error("office cell");
  const value = cell?.formattedValue ?? cell?.effectiveValue?.stringValue;
  if (value == null && cell?.effectiveValue) throw new Error("office format");
  if (value?.includes("\0")) throw new Error("office formatting");
  return value === "" || value == null ? null : value;
}

export function readOfficeRow(cells, descriptionColumn) {
  return { description: display(cells[descriptionColumn]), memo: display(cells[6]) };
}

export function officePreview(book, stored, identity, note, issues, records) {
  const source = book.officeRows;
  if (!source) return;
  const matched = new Set(),
    targets = new Map();
  const lookup = new Map(stored.map((t) => [identity(t), t]));
  const counts = {
    sourceRows: source.size,
    matched: 0,
    descriptions: 0,
    memos: 0,
    empty: 0,
    transactionNotes: 0,
    entryNotes: 0,
    unmatched: 0,
    duplicates: 0,
  };
  const bind = (row, transactionId, lineNo) => {
    if (!source.has(row)) {
      note(issues, "unknownOfficeRow", row);
      return;
    }
    const dest = JSON.stringify([transactionId, lineNo]);
    if (matched.has(row) || targets.has(dest)) {
      counts.duplicates++;
      note(issues, "ambiguousOfficeRow", row);
      return;
    }
    matched.add(row);
    const { description, memo } = source.get(row);
    if (description == null && memo == null) {
      counts.empty++;
      return;
    }
    targets.set(dest, { transaction_id: transactionId, line_no: lineNo, description, memo });
    if (lineNo == null) counts.transactionNotes++;
    else counts.entryNotes++;
    if (description != null) counts.descriptions++;
    if (memo != null) counts.memos++;
  };
  for (const tx of book.transactions) {
    const prior = lookup.get(identity(tx));
    if (!prior || prior.parts.length !== tx.parts.length) continue;
    // Single lines double as the transaction. Older implicit splits have
    // no independent header, so the last real line stays a posting.
    const shared = tx.parts.some((p) => p.row === tx.row);
    if (!shared || tx.parts.length === 1) bind(tx.row, prior.id, null);
    tx.parts.forEach((p, i) => {
      if (shared && tx.parts.length === 1) return;
      bind(p.row, prior.id, prior.parts[i].line);
    });
  }
  counts.matched = matched.size;
  counts.unmatched = source.size - matched.size;
  if (counts.unmatched || targets.size + counts.empty !== source.size)
    note(issues, "unresolvedOfficeMapping");
  for (const row of targets.values()) records.push(row);
  return counts;
}

const noteKey = (row) => JSON.stringify([row.transaction_id, row.line_no]);

async function compareNotes(client, source) {
  const { rows } = await client.query(
    `SELECT transaction_id, line_no, description, memo
     FROM public.accounting_office_notes ORDER BY transaction_id, line_no NULLS FIRST`,
  );
  const pending = new Map(source.map((row) => [noteKey(row), row]));
  const counts = {
    source: source.length,
    stored: rows.length,
    matched: 0,
    duplicates: source.length - pending.size,
    unexpected: 0,
    changed: 0,
    missing: 0,
  };
  for (const row of rows) {
    const key = noteKey(row);
    const proposed = pending.get(key);
    if (!proposed) counts.unexpected++;
    else if (row.description !== proposed.description || row.memo !== proposed.memo)
      counts.changed++;
    else counts.matched++;
    pending.delete(key);
  }
  counts.missing = pending.size;
  return { counts, pending: [...pending.values()], rows };
}

export const consistentNotes = (counts) =>
  counts.duplicates === 0 && counts.unexpected === 0 && counts.changed === 0;

export async function reconcileOffice(client, source, expected, fingerprint) {
  const {
    rows: [rights],
  } = await client.query(`
    SELECT NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c, LATERAL aclexplode(c.relacl) a
      WHERE c.oid = 'public.accounting_office_notes'::regclass
      AND a.grantee NOT IN (c.relowner, 'dgkma_accounting_office'::regrole)
    ) AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_auth_members
      WHERE 'dgkma_accounting_office'::regrole IN (member, roleid)
    ) AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
      WHERE rolname IN ('dgkma_read', 'dgkma_dues', 'dgkma_backup')
      AND has_any_column_privilege(oid, 'public.accounting_office_notes', 'SELECT,INSERT,UPDATE')
    ) AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='dgkma_accounting_office'
      AND NOT (rolsuper OR rolcanlogin OR rolbypassrls OR rolcreaterole)
    ) AS restricted`);
  if (!rights.restricted) throw new Error("office grants");
  if (expected) {
    // Never include bound source rows in statement or error logs.
    await client.query("SET LOCAL log_parameter_max_length = 0");
    await client.query("SET LOCAL log_parameter_max_length_on_error = 0");
  }
  await client.query("SET LOCAL ROLE dgkma_accounting_office");
  const { counts, pending, rows } = await compareNotes(client, source);
  const signature = fingerprint(source, rows);
  if (expected) {
    if (expected !== signature || !consistentNotes(counts))
      throw new Error("office source changed");
    if (pending.length) {
      const result = await client.query(
        `INSERT INTO public.accounting_office_notes (transaction_id, line_no, description, memo)
          SELECT transaction_id, line_no, description, memo
          FROM jsonb_to_recordset($1::jsonb) AS n(transaction_id uuid, line_no int, description text, memo text)`,
        [JSON.stringify(pending)],
      );
      if (result.rowCount !== pending.length) throw new Error("office insert");
    }
    const after = await compareNotes(client, source);
    if (!consistentNotes(after.counts) || after.counts.missing)
      throw new Error("office comparison");
  }
  await client.query("RESET ROLE");
  // Return only counters and one digest of the entire read set.
  return { counts, signature };
}
