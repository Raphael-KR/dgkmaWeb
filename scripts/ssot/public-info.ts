import { isDeepStrictEqual } from "node:util";
import type { Client } from "pg";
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
    source: "v6.15.0:client/src/features/about/condolence.tsx",
    data: supportSchema.parse(publicSupport),
  },
  {
    kind: "annual",
    effective: null,
    through: "2026-12-31",
    source: "v6.15.0:client/src/features/about/dues.tsx",
    data: annualBenefitsSchema.parse(benefits2026),
  },
];
type Mode = "preview" | "apply" | "verify";
let stage = "arguments";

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

async function run(mode: Mode) {
  stage = "development-connection";
  const write = mode === "apply";
  const client: Client = developmentClient({ write });
  try {
    await client.connect();
    await client.query(write ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const {
      rows: [target],
    } = await client.query("SELECT current_database() AS name");
    if (target.name !== "heliumdb") throw new Error("Wrong database");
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
    if (mode === "verify" || complete) {
      stage = "compare-published-fields";
      if (
        (await compareExisting(client)).length ||
        !isDeepStrictEqual(await readPublicInfo(client, observed), original)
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
  if (args.length > 1 || (args.length && !["--apply", "--verify"].includes(args[0]))) {
    throw new Error("Invalid arguments");
  }
  if (args[0] === "--apply") await run("apply");
  await run(args.length ? "verify" : "preview");
}

main().catch(() => {
  console.error(JSON.stringify({ stage, verified: false }));
  process.exitCode = 1;
});
