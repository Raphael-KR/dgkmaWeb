// Run in the Replit workspace so the production connection string stays there.
import pg from "pg";

const connectionString = process.env.PROD_DATABASE_READONLY_URL;
if (!connectionString) process.exit(2);

const db = new pg.Client({
  connectionString,
  application_name: "alumni-contacts-roster-preview",
  connectionTimeoutMillis: 12000,
  statement_timeout: 45000,
  options: "-c default_transaction_read_only=on",
});
try {
  await db.connect();
  await db.query("BEGIN READ ONLY");
  const {
    rows: [mode],
  } = await db.query(
    "SELECT current_database() AS db, current_user AS actor, current_setting('transaction_read_only') AS read_only",
  );
  if (mode.db === "neondb" && mode.actor === "dgkma_read" && mode.read_only === "on") {
    const { rows } = await db.query(`
      SELECT id AS uid, generation AS cohort, department, alumni_name AS first, alumni_mobile AS phone
      FROM public.users WHERE alumni_name IS NOT NULL ORDER BY id
    `);
    await db.query("ROLLBACK");
    process.stdout.write(JSON.stringify(rows));
  } else {
    process.exitCode = 3;
  }
} catch {
  // The caller can report the failure stage without logging a URL or a roster row.
  process.exitCode = 4;
} finally {
  await db.end();
}
