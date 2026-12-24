import { isDeepStrictEqual } from "node:util";
import { readFileSync } from "node:fs";
import pg, { type Client } from "pg";
import { developmentClient } from "../lib/dues-db-preview.mjs";
import { readPublicInfo } from "../../server/modules/public-info/read";
import { effectiveRatesSql } from "../../server/modules/dues/rates-sql";
import {
  annualBenefitsSchema,
  profileSchema,
  publicSchedule,
  supportSchema,
} from "../../shared/contracts/public-info";
import {
  benefits2026,
  originalPublicInfo,
  publicProfile,
  publicSupport,
  supportEffectiveFrom,
} from "../../shared/public-info-source";

const observed = "2026-12-13";
const records = [
  {
    kind: "profile",
    effective: null,
    through: null,
    source: "v6.15.0:shared/association.ts + shared/site.ts",
    data: profileSchema.parse(publicProfile),
  },
  {
    kind: "support",
    effective: supportEffectiveFrom,
    through: null,
    source: "v6.18.0:shared/public-info-source.ts + client/src/features/about/condolence.tsx",
    data: supportSchema.parse(publicSupport),
  },
  {
    kind: "annual",
    effective: null,
    through: "2026-12-31",
    source: "v6.18.0:client/src/features/about/dues.tsx (family scope in support)",
    data: annualBenefitsSchema.parse(benefits2026),
  },
];
type Mode = "preview" | "apply" | "verify";
let stage = "arguments";
let facts: Record<string, number | boolean | string> = {};

// Only the existing management console executes the approved production SQL.
// No credentials, development rows or member data are used to create it.
function productionSql(structure: boolean) {
  if (structure) {
    const ddl = readFileSync(new URL("./public-info.sql", import.meta.url), "utf8");
    return `BEGIN;\nSET LOCAL dgkma.public_info_target = 'neondb';\n${ddl}COMMIT;`;
  }
  const original = originalPublicInfo(observed);
  const rows = pg.escapeLiteral(JSON.stringify(records));
  const rates = pg.escapeLiteral(JSON.stringify(original.dues.rates));
  const name = pg.escapeLiteral(original.president);
  return `DO $initial_public_info$
DECLARE
  material jsonb := ${rows}::jsonb;
  expected_rates jsonb := ${rates}::jsonb;
  actual_rates jsonb;
BEGIN
  IF current_database() <> 'neondb' THEN
    RAISE EXCEPTION 'Expected neondb, connected to %', current_database();
  END IF;
  PERFORM set_config('lock_timeout','5s',true);
  LOCK TABLE public.association_profiles, public.association_benefits IN SHARE ROW EXCLUSIVE MODE;
  LOCK TABLE public.dues_rates, public.officer_appointments IN SHARE MODE;
  IF EXISTS (SELECT FROM public.association_profiles) OR EXISTS (SELECT FROM public.association_benefits) THEN
    RAISE EXCEPTION 'Expected empty public information tables, verify existing rows first';
  END IF;
  IF (SELECT count(*) FROM public.officer_presidents WHERE is_current_term) <> 1 OR NOT EXISTS (
    SELECT FROM public.officer_presidents WHERE is_current_term
    AND term = ${benefits2026.presidentTerm} AND recorded_name = ${name}
  ) THEN
    RAISE EXCEPTION 'Current president differs from approved public edition';
  END IF;
  WITH periods AS (SELECT DATE '2026-12-31' AS as_of, 2026 AS year),
       rates AS (${effectiveRatesSql})
  SELECT jsonb_agg(to_jsonb(rates)-'as_of') INTO actual_rates FROM rates;
  IF actual_rates IS NULL OR jsonb_array_length(actual_rates) <> jsonb_array_length(expected_rates)
    OR NOT actual_rates @> expected_rates OR EXISTS (SELECT FROM public.dues_rates WHERE year=2027) THEN
    RAISE EXCEPTION 'Unexpected rates for initial transfer, 2026 role count %', jsonb_array_length(actual_rates);
  END IF;
  INSERT INTO public.association_profiles
    (observed_on, effective_from, valid_through, source_ref, public_data, verified_at)
    SELECT DATE '${observed}', effective, through, source, data, now()
    FROM jsonb_to_recordset(material) AS r(kind text, effective date, through date, source text, data jsonb)
    WHERE kind = 'profile';
  INSERT INTO public.association_benefits
    (kind, observed_on, effective_from, valid_through, source_ref, public_data, verified_at)
    SELECT kind, DATE '${observed}', effective, through, source, data, now()
    FROM jsonb_to_recordset(material) AS r(kind text, effective date, through date, source text, data jsonb)
    WHERE kind IN ('support','annual');
  IF (SELECT count(*) FROM public.association_profiles) <> 1 OR
     (SELECT count(*) FROM public.association_benefits) <> 2 THEN
    RAISE EXCEPTION 'Expected one public profile and two benefit records';
  END IF;
END
$initial_public_info$;`;
}

async function verifyCutover(client: Client, database: "heliumdb" | "neondb") {
  stage = "check-editions";
  const {
    rows: [summary],
  } = await client.query(`
    SELECT (SELECT count(*)::int FROM public.association_profiles) AS profiles,
           count(*)::int AS benefits,
           count(*) FILTER (WHERE kind='support' AND effective_from IS NULL
             AND observed_on=DATE '2026-12-21' AND verified_at IS NOT NULL)::int AS previews
    FROM public.association_benefits`);
  const preview = database === "heliumdb" && summary.previews === 1;
  facts = { database, ...summary, expectedBenefits: preview ? 4 : 2 };
  if (
    summary.profiles !== 1 ||
    summary.benefits !== (preview ? 4 : 2) ||
    (!preview && summary.previews)
  ) {
    throw new Error("Unexpected public editions");
  }
  if (database === "neondb") {
    stage = "verify-backup-access";
    const { rows } = await client.query(`
      SELECT FROM (VALUES ('public.association_profiles'), ('public.association_benefits')) t(rel)
      WHERE NOT has_table_privilege('dgkma_backup',rel,'SELECT')
         OR has_column_privilege(current_user,rel,'source_ref','SELECT')
         OR has_any_column_privilege(current_user,rel,'UPDATE,INSERT')
         OR has_table_privilege(current_user,rel,'DELETE')`);
    facts.accessMismatch = rows.length;
    if (rows.length) throw new Error("Public information access mismatch");
  }
  const results = [];
  for (const day of ["2026-12-25", "2026-12-31", "2027-01-01", "2027-01-10", "2027-01-11"]) {
    stage = `compare-public-fields-${day}`;
    const expected = originalPublicInfo(day);
    const actual = await readPublicInfo(client, day, database);
    // Keep the archived development draft separate from the production comparison.
    const expectedSupport =
      preview && expected.support
        ? {
            ...expected.support,
            familyScope:
              "권리회원 본인과 배우자, 두 사람 각각의 부모·자녀·친조부모·외조부모가 지원 대상입니다.",
            effectiveFrom: null,
          }
        : expected.support;
    facts = {
      database,
      day,
      preview,
      profile: isDeepStrictEqual(expected.profile, actual.profile),
      president: expected.president === actual.president,
      support: isDeepStrictEqual(expectedSupport, actual.support),
      annual: isDeepStrictEqual(expected.annual, actual.annual),
      rates: isDeepStrictEqual(expected.dues, actual.dues),
    };
    if (!isDeepStrictEqual({ ...expected, support: expectedSupport }, actual)) {
      throw new Error("Projection mismatch");
    }
    results.push({ day, rates: actual.dues.rates.length, status: actual.dues.status });
  }
  return { ...summary, preview, results };
}

async function compareExisting(client: Client) {
  const { rows } = await client.query(
    `SELECT kind, to_char(effective_from,'YYYY-MM-DD') AS effective,
       to_char(valid_through,'YYYY-MM-DD') AS through, source_ref AS source,
       public_data AS data, verified_at IS NOT NULL AS verified, observed_on = $1 AS baseline
     FROM (
       SELECT 'profile' AS kind, observed_on, effective_from, valid_through, source_ref,
              public_data, verified_at FROM public.association_profiles
       UNION ALL
       SELECT kind, observed_on, effective_from, valid_through, source_ref,
              public_data, verified_at FROM public.association_benefits
     ) existing`,
    [observed],
  );
  // This is an initial import only. Never treat a later revision as a missing seed.
  const missing = new Map(records.map((record) => [record.kind, record]));
  for (const { verified, baseline, ...record } of rows) {
    if (!verified || !baseline || !isDeepStrictEqual(missing.get(record.kind), record)) {
      throw new Error("Conflicting public material");
    }
    missing.delete(record.kind);
  }
  return Array.from(missing.values());
}

async function run(mode: Mode, production = false) {
  stage = production ? "production-read" : "development-connection";
  const write = mode === "apply";
  const database = production ? "neondb" : "heliumdb";
  const connectionString = process.env.PROD_DATABASE_READONLY_URL;
  if (production && (write || !connectionString || process.env.REPLIT_DEPLOYMENT === "1")) {
    throw new Error("Production verification requires a separate read-only connection");
  }
  const client: Client = production
    ? new pg.Client({
        connectionString,
        options: "-c default_transaction_read_only=on",
        connectionTimeoutMillis: 10000,
      })
    : developmentClient({ write });
  try {
    await client.connect();
    await client.query(write ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const {
      rows: [target],
    } = await client.query(`SELECT current_database() AS name, current_user='dgkma_read' AS reader,
          current_setting('transaction_read_only')='on' AS readonly`);
    facts = { expectedDatabase: database, ...target };
    if (target.name !== database || (production && !(target.reader && target.readonly))) {
      throw new Error("Wrong database or role");
    }
    // A revised development edition is not a missing initial row. Never re-seed it.
    const revised =
      mode === "preview" &&
      (
        await client.query(
          "SELECT 1 FROM public.association_benefits WHERE observed_on > $1 LIMIT 1",
          [observed],
        )
      ).rows.length > 0;
    if (mode === "verify" || revised) {
      const result = await verifyCutover(client, database);
      await client.query("ROLLBACK");
      console.log(JSON.stringify({ database, mode, ...result, projectionVerified: true }));
      return;
    }
    if (write) {
      await client.query(
        "LOCK TABLE public.association_profiles, public.association_benefits IN SHARE ROW EXCLUSIVE MODE",
      );
      await client.query("LOCK TABLE public.dues_rates, public.officer_appointments IN SHARE MODE");
    }
    stage = "compare-current-records";
    const missing = await compareExisting(client);
    stage = "compare-president-and-rates";
    const original = originalPublicInfo(observed);
    const { rows: chairs } = await client.query(
      "SELECT term, recorded_name FROM public.officer_presidents WHERE is_current_term",
    );
    if (
      chairs.length !== 1 ||
      chairs[0].term !== benefits2026.presidentTerm ||
      chairs[0].recorded_name !== original.president
    )
      throw new Error("President mismatch");
    const { rows: rates } = await client.query(
      `WITH periods AS (SELECT $1::date AS as_of, extract(year FROM $1::date)::int AS year),
       rates AS (${effectiveRatesSql}) SELECT role, monthly, annual FROM rates`,
      [observed],
    );
    if (!isDeepStrictEqual(publicSchedule(rates), original.dues)) throw new Error("Rate mismatch");
    if (write) {
      stage = "insert-missing-records";
      for (const record of missing) {
        const args = [
          observed,
          record.effective,
          record.through,
          record.source,
          JSON.stringify(record.data),
        ];
        if (record.kind === "profile") {
          await client.query(
            `INSERT INTO public.association_profiles
             (observed_on,effective_from,valid_through,source_ref,public_data,verified_at)
             VALUES ($1,$2,$3,$4,$5,now())`,
            args,
          );
        } else {
          await client.query(
            `INSERT INTO public.association_benefits
             (observed_on,effective_from,valid_through,source_ref,public_data,verified_at,kind)
             VALUES ($1,$2,$3,$4,$5,now(),$6)`,
            [...args, record.kind],
          );
        }
      }
    }
    const complete = write || missing.length === 0;
    if (complete) {
      stage = "compare-published-fields";
      if (
        (await compareExisting(client)).length ||
        !isDeepStrictEqual(await readPublicInfo(client, observed, database), original)
      ) {
        throw new Error("Projection mismatch");
      }
    }
    stage = "commit";
    await client.query(write ? "COMMIT" : "ROLLBACK");
    console.log(
      JSON.stringify({
        mode,
        existing: records.length - missing.length,
        missingBefore: missing.length,
        inserted: write ? missing.length : 0,
        matchedRates: rates.length,
        projectionVerified: complete,
      }),
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 2 && args[0] === "--production") {
    if (args[1] === "--verify") return run("verify", true);
    if (args[1] === "--structure-sql" || args[1] === "--data-sql") {
      console.log(productionSql(args[1] === "--structure-sql"));
      return;
    }
  }
  if (args.length > 1 || (args.length && !["--apply", "--verify"].includes(args[0]))) {
    throw new Error("Invalid arguments");
  }
  if (args[0] === "--apply") await run("apply");
  await run(args.length ? "verify" : "preview");
}

main().catch((error) => {
  const sqlState = /^[A-Z0-9]{5}$/.test(error?.code) ? error.code : undefined;
  console.error(JSON.stringify({ stage, facts, sqlState, verified: false }));
  process.exitCode = 1;
});
