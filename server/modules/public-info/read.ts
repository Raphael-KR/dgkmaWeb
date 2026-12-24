import type { Pool } from "pg";
import {
  annualBenefitsSchema,
  profileSchema,
  publicInfoSchema,
  publicSchedule,
  supportSchema,
} from "../../../shared/contracts/public-info";
import { effectiveRatesSql } from "../dues/rates-sql";

// The CLI checks the same public projection in its import transaction. Nothing
// here joins the membership roster or exposes internal policy references.
export async function readPublicInfo(
  database: Pick<Pool, "query">,
  asOf: string,
  expectedDatabase: "heliumdb" | "neondb",
) {
  const { rows } = await database.query(
    `WITH periods AS (
       SELECT $1::date AS as_of, extract(year FROM $1::date)::int AS year
     ), rates AS (${effectiveRatesSql}), benefits AS (
       SELECT kind, public_data, effective_from
       FROM public.association_benefits
       WHERE verified_at IS NOT NULL
         AND $1::date <@ daterange(coalesce(effective_from, observed_on), valid_through, '[]')
     )
     SELECT p.public_data AS profile,
       (SELECT recorded_name FROM public.officer_presidents WHERE is_current_term) AS president,
       s.public_data AS support, to_char(s.effective_from,'YYYY-MM-DD') AS effective,
       b.public_data AS annual,
       (SELECT recorded_name FROM public.officer_presidents
        WHERE term = (b.public_data->>'presidentTerm')::int) AS sponsor,
       coalesce((SELECT jsonb_agg(to_jsonb(rates)-'as_of') FROM rates), '[]') AS rates
     FROM public.association_profiles p
     LEFT JOIN benefits s ON s.kind='support'
     LEFT JOIN benefits b ON b.kind='annual'
     WHERE current_database() = $2::text AND p.verified_at IS NOT NULL
       AND $1::date <@ daterange(coalesce(p.effective_from,p.observed_on),p.valid_through,'[]')`,
    [asOf, expectedDatabase],
  );
  if (rows.length !== 1) {
    throw new Error(
      `Expected one public profile on ${asOf} in ${expectedDatabase}, found ${rows.length}`,
    );
  }
  const [row] = rows;
  const dues = publicSchedule(row.rates);
  return publicInfoSchema.parse({
    asOf,
    president: row.president,
    profile: profileSchema.parse(row.profile),
    support: row.support && {
      ...supportSchema.parse(row.support),
      effectiveFrom: row.effective,
    },
    annual:
      row.annual && dues.status === "published"
        ? { ...annualBenefitsSchema.parse(row.annual), president: row.sponsor }
        : null,
    dues,
  });
}
