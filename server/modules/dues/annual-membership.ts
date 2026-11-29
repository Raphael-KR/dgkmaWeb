import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import type { MembershipStatus } from "@shared/contracts";
import { koreaCalendarDay } from "@shared/domain/korea-date";
import {
  assessAnnualDues,
  type AnnualEligibilityInput,
  type AnnualDuesSchedule,
} from "./annual-eligibility";
import {
  CONFIRMATION_DATE,
  type AssociationMembershipHistory,
} from "./association-membership-period";

type Role = NonNullable<AnnualEligibilityInput["roles"]>[number]["role"];
type Rate = {
  id: number;
  role: keyof AnnualDuesSchedule["rates"];
  monthly: number;
  annual: number;
};
type Evidence = {
  id: string;
  status: string;
  graduation: string | null;
  joined: string | null;
  deceasedOn?: string | null;
  history: { type: string; on: string }[];
  opening: boolean;
  openingComplete: boolean;
  roleReview: number | null;
  ledgerReview: number | null;
  through: string | null;
  relinkedOn: string | null;
  rates: Rate[];
  roles: { role: Role | "명예회원"; on: string; until: string | null }[];
  payments: { paidOn: string; amount: number; createdAt: string | null }[];
  previous: { on: string; eligible: boolean } | null;
};

// One statement gives a consistent view of the registry, dated evidence and allocations.
export async function readAnnualMembership(
  database: Pool | PoolClient,
  ids: string[] | null,
  on = koreaCalendarDay(),
  reviewedOn = on,
) {
  const year = Number(on.slice(0, 4));
  const { rows } = await database.query<Evidence>(
    `
    WITH rates AS (
      SELECT DISTINCT ON (role) id, role, monthly, annual
      FROM public.dues_rates WHERE year=$3 AND effective_on <= $2::date
      ORDER BY role, effective_on DESC, version DESC
    ), ledger AS (
      SELECT id, data_through FROM public.dues_source_reviews WHERE kind='ledger' AND year=$3
        AND reviewed_on <= $5::date AND member_id IS NULL AND confirmed
      ORDER BY reviewed_on DESC LIMIT 1
    )
    SELECT u.id, u.alumni_status AS status, u.graduation_date AS graduation,
      CASE WHEN u.alumni_status='사망' THEN substring(u.alumni_memo FROM
        '(?:^|[;|[:space:]])(?:본인[[:space:]]*)?(?:사망|별세)(?:일자|일)?[[:space:]]*[:：][[:space:]]*([0-9]{4}-[0-9]{2}-[0-9]{2})(?:$|[^0-9])') END AS "deceasedOn",
      to_char(u.joined_at AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD') AS joined,
      coalesce((SELECT jsonb_agg(jsonb_build_object('type',e->>'type','on',
        to_char((e->>'at')::timestamptz AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD')) ORDER BY ord)
        FROM jsonb_array_elements(u.membership_history) WITH ORDINALITY v(e,ord)
        WHERE e->>'type' IN ('가입 확정','탈퇴원 접수','사망 기록')), '[]') AS history,
      EXISTS (SELECT 1 FROM public.dues_source_reviews WHERE member_id=u.id AND kind='opening'
        AND confirmed AND reviewed_on=$4::date) AS opening,
      EXISTS (SELECT 1 FROM public.dues_source_reviews WHERE member_id IS NULL AND kind='opening'
        AND confirmed AND reviewed_on=$4::date) AS "openingComplete",
      (SELECT CASE WHEN confirmed THEN id END FROM public.dues_source_reviews
        WHERE (member_id=u.id OR member_id IS NULL AND kind='roles') AND year=$3
          AND kind IN ('roles','opening') AND reviewed_on <= $2::date
        ORDER BY reviewed_on DESC, member_id NULLS LAST, id DESC LIMIT 1) AS "roleReview",
      (SELECT id FROM ledger) AS "ledgerReview",
      (SELECT to_char(data_through,'YYYY-MM-DD') FROM ledger) AS through,
      (SELECT to_char(max(reviewed_on),'YYYY-MM-DD') FROM public.dues_source_reviews
        WHERE member_id=u.id AND kind='relink' AND year=$3 AND confirmed AND reviewed_on <= $2::date) AS "relinkedOn",
      coalesce((SELECT jsonb_agg(to_jsonb(rates)) FROM rates),'[]') AS rates,
      coalesce((SELECT jsonb_agg(jsonb_build_object('role',r.role,'on',coalesce(r.term_from,r.observed_on),
        'until',r.term_to)) FROM public.dues_member_roles r WHERE r.member_id=u.id AND r.year=$3
        AND coalesce(r.term_from,r.observed_on) <= $2::date),'[]') AS roles,
      coalesce((SELECT jsonb_agg(jsonb_build_object('paidOn',r.received_on,'amount',p.amount,
        'createdAt',p.created_at AT TIME ZONE 'UTC') ORDER BY r.received_on DESC,p.id DESC)
        FROM public.payments p JOIN public.dues_receipts r ON r.id=p.dues_receipt_id
        WHERE p.user_id=u.id AND p.year=$3 AND p.type='연회비' AND p.status='ledger_staged'
          AND r.received_on <= LEAST($2::date,coalesce((SELECT data_through FROM ledger),$2::date))),'[]') AS payments,
      (SELECT jsonb_build_object('on',d.as_of,'eligible',d.eligible) FROM public.dues_decisions d
        WHERE d.member_id=u.id AND d.kind='month-end' AND d.is_current
          AND d.as_of=date_trunc('month',$2::date)::date-1) AS previous
    FROM public.users u WHERE ($1::uuid[] IS NULL OR u.id=ANY($1::uuid[]))`,
    [ids, on, year, CONFIRMATION_DATE, reviewedOn],
  );
  return rows.map((row) => evaluateMember(row, on, year));
}

export function evaluateMember(row: Evidence, on: string, year: number) {
  const deathDate = row.status === "사망" ? z.string().date().safeParse(row.deceasedOn) : null;
  const events: AssociationMembershipHistory["events"][number][] = row.history.map((event) => ({
    type:
      event.type === "가입 확정"
        ? "approved"
        : event.type === "탈퇴원 접수"
          ? "withdrawn"
          : "deceased",
    // If the date is unknown, a death record only establishes inactivity from its recording day.
    on: event.type === "사망 기록" && deathDate?.success ? deathDate.data : event.on,
  }));
  if (row.joined && !events.some((e) => e.type === "approved" && e.on === row.joined))
    events.unshift({ type: "approved", on: row.joined });
  // Baseline deaths may predate the change log. Their recording date is not the date of death.
  if (
    row.status === "사망" &&
    !events.some((e) => e.type === "deceased") &&
    (deathDate?.success || on === koreaCalendarDay())
  )
    events.push({ type: "deceased", on: deathDate?.success ? deathDate.data : on });
  const lastWithdrawal = events
    .filter((e) => e.type === "withdrawn" && e.on <= on)
    .map((e) => e.on)
    .sort()
    .at(-1);
  const relinkPending = lastWithdrawal && (!row.relinkedOn || row.relinkedOn < lastWithdrawal);
  const roles = row.roles.flatMap((r) =>
    r.role === "명예회원" ? [] : [{ year, effectiveOn: r.on, role: r.role }],
  );
  const schedule: AnnualDuesSchedule = {
    year,
    rates: Object.fromEntries(row.rates.map((r) => [r.role, r])),
  };
  const honorary = row.roles.some((r) => r.role === "명예회원" && (!r.until || r.until >= on));
  const input: AnnualEligibilityInput = {
    on,
    membership: {
      graduationOn: row.graduation?.trim().replace(/\./g, "-").replace(/-$/, "") ?? null,
      confirmedRightsOn20261121: row.opening
        ? true
        : row.openingComplete && on >= CONFIRMATION_DATE && !row.payments.length
          ? false
          : null,
      events,
    },
    honoraryMemberOnDate:
      row.roleReview || (row.previous?.eligible === true && on.slice(8) <= "10") ? honorary : null,
    schedule,
    roles: row.roleReview ? roles : null,
    previousMonthEnd: row.previous,
    payments: row.ledgerReview && !relinkPending ? row.payments.map((p) => ({ ...p, year })) : null,
  };
  const assessment = assessAnnualDues(input);
  const rateId = row.rates.find((r) => r.role === assessment.rate?.role)?.id ?? null;
  const last = row.payments[0];
  const status: MembershipStatus = {
    on,
    year,
    tier:
      assessment.eligible === true
        ? "권리회원"
        : assessment.eligible === false
          ? "일반회원"
          : "등급 확인 필요",
    eligible: assessment.eligible,
    reason: assessment.reason,
    isPaid:
      assessment.rate !== null &&
      assessment.paid !== null &&
      assessment.paid >= assessment.rate.annual,
    annualDues: assessment.rate?.annual ?? null,
    paidAmount: assessment.paid,
    dataThrough: row.through,
    lastPaidOn: last?.paidOn ?? null,
    currentYearPayment: last ? { createdAt: last.createdAt } : null,
  };
  return {
    id: row.id,
    status,
    assessment,
    rateId,
    ledgerReview: row.ledgerReview,
    memberReview: row.roleReview,
    paymentCount: row.payments.length,
  };
}
