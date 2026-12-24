import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import type { MembershipStatus } from "@shared/contracts";
import { koreaCalendarDay } from "@shared/domain/korea-date";
import {
  assessAnnualDues,
  graceAssessmentDay,
  type AnnualEligibilityInput,
  type AnnualDuesSchedule,
} from "./annual-eligibility";
import type { AssociationMembershipHistory } from "./association-membership-period";
import { effectiveRatesSql } from "./rates-sql";
import { latestLedgerReviewSql } from "./ledger-review";

type Role = NonNullable<AnnualEligibilityInput["roles"]>[number]["role"];
type Rate = {
  role: keyof AnnualDuesSchedule["rates"];
  monthly: number;
  annual: number;
};
type Appointment = {
  position: string;
  startYear: number | null;
  from: string | null;
  through: string | null;
};
type Evidence = {
  id: string;
  asOf: string;
  paymentsThrough: string;
  status: string;
  registeredOn: string | null;
  graduation: string | null;
  joined: string | null;
  deceasedOn?: string | null;
  history: { type: string; on: string }[];
  rolesUnconfirmed: boolean;
  officesUnconfirmed?: boolean;
  ledgerReview: number | null;
  through: string | null;
  ledgerVerifiedThrough: string | null;
  relinkedOn: string | null;
  rates: Rate[];
  roles: { role: Role | "명예회원"; on: string; until: string | null }[];
  appointments?: Appointment[] | null;
  payments: { paidOn: string; amount: number; createdAt: string | null }[];
};

function appointmentRole(position: string): Role | null {
  const title = position.replace(/\s+/g, "");
  if (title.endsWith("지부장(부회장)")) return "부회장";
  const role = title.split("(")[0];
  switch (role) {
    case "회장":
    case "총회의장":
    case "수석부회장":
    case "부회장":
    case "감사":
    case "명예회장":
      return role;
    case "지역부회장":
    case "운영부회장":
    case "여성부회장":
      return "부회장";
    case "고문":
      return "일반회원";
    default:
      return role.endsWith("이사") ? "이사" : null;
  }
}

// The SQL window includes earlier offices in this dues year, even after resignation.
// A known start year alone doesn't prove that the appointment had begun mid-year.
function withAppointments(row: Evidence): Evidence {
  if (!row.appointments?.length || row.officesUnconfirmed) return row;
  const roles = [...row.roles];
  const uncertain = new Set<Role | null>();
  const year = Number(row.asOf.slice(0, 4));
  for (const office of row.appointments) {
    const role = appointmentRole(office.position);
    const started =
      office.from !== null ||
      (office.startYear !== null && (office.startYear < year || row.asOf.endsWith("-12-31"))) ||
      (office.through !== null && office.through <= row.asOf);
    if (role && started) {
      roles.push({ role, on: office.from ?? row.asOf, until: office.through });
    } else {
      uncertain.add(role === "명예회장" ? "일반회원" : role);
    }
  }
  if (!uncertain.size) return { ...row, roles };
  const known = row.rates.filter(
    (rate) => rate.role === "일반회원" || roles.some((r) => r.role === rate.role),
  );
  const affectsRate = Array.from(uncertain).some((role) => {
    const possible = row.rates.find((r) => r.role === role);
    const candidates = role === null ? row.rates : possible ? [possible] : [];
    return (
      !candidates.length ||
      candidates.some((r) => !known.some((k) => k.monthly >= r.monthly && k.annual >= r.annual))
    );
  });
  return { ...row, roles, officesUnconfirmed: affectsRate };
}

// One statement gives a consistent view of the registry, dated evidence and allocations.
export async function readAnnualMembership(
  database: Pool | PoolClient,
  ids: string[] | null,
  on = koreaCalendarDay(),
  paymentsThrough = on,
  excludedAllocations: readonly string[] = [],
  source: "website" | "onboarding" = "website",
) {
  const restricted = source === "onboarding";
  const membersTable = restricted ? "public.dues_assessment_members" : "public.users";
  const deceasedDate = restricted
    ? "u.deceased_on"
    : `CASE WHEN u.alumni_status='사망' THEN substring(u.alumni_memo FROM
        '(?:^|[;|[:space:]])(?:본인[[:space:]]*)?(?:사망|별세)(?:일자|일)?[[:space:]]*[:：][[:space:]]*([0-9]{4}-[0-9]{2}-[0-9]{2})(?:$|[^0-9])') END`;
  const priorDay = graceAssessmentDay(on);
  const days = priorDay ? [on, priorDay] : [on];
  const { rows } = await database.query<Evidence>(
    `
    WITH periods AS (
      SELECT as_of, extract(year FROM as_of)::int AS year,
             LEAST($4::date, make_date(extract(year FROM as_of)::int,12,31)) AS paid_through
      FROM unnest($3::date[]) AS days(as_of)
    ), official AS (
      SELECT term FROM public.officer_appointments WHERE is_current_term
    ), offices AS (
      SELECT a.member_id, p.as_of, jsonb_agg(jsonb_build_object(
        'position',a.position,'startYear',a.start_year,
        'from',a.dues_from,'through',a.dues_through) ORDER BY a.term,a.display_order) AS appointments
      FROM public.officer_appointments a CROSS JOIN periods p
      LEFT JOIN (
        SELECT term, min(start_year) AS start_year, max(end_year) AS end_year
        FROM public.officer_presidents GROUP BY term
      ) term ON term.term=a.term
      WHERE a.holds_office AND a.member_id IS NOT NULL
        AND a.term <= (SELECT term FROM official)
        AND ($1::uuid[] IS NULL OR a.member_id=ANY($1::uuid[]))
        -- Term years only bound undated historical records. They never supply an appointment date.
        AND coalesce(a.dues_from <= p.as_of, a.start_year <= p.year, term.start_year <= p.year, true)
        AND coalesce(a.dues_through >= make_date(p.year,1,1), a.end_year >= p.year, term.end_year >= p.year, true)
      GROUP BY a.member_id,p.as_of
    ), rates AS (
      ${effectiveRatesSql}
    ), ledger AS (
      SELECT DISTINCT ON (p.as_of) p.as_of, r.id, r.data_through
      FROM periods p JOIN public.dues_source_reviews r ON r.year=p.year
      WHERE r.kind='ledger' AND r.reviewed_on <= $2::date AND r.member_id IS NULL AND r.confirmed
      ORDER BY p.as_of, r.reviewed_on DESC, r.id DESC
    )
    SELECT u.id, to_char(p.as_of,'YYYY-MM-DD') AS "asOf",
      to_char(p.paid_through,'YYYY-MM-DD') AS "paymentsThrough",
      u.alumni_status AS status, u.graduation_date AS graduation,
      to_char(u.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD') AS "registeredOn",
      ${deceasedDate} AS "deceasedOn",
      to_char(u.joined_at AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD') AS joined,
      coalesce((SELECT jsonb_agg(jsonb_build_object('type',e->>'type','on',
        to_char((e->>'at')::timestamptz AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD')) ORDER BY ord)
        FROM jsonb_array_elements(u.membership_history) WITH ORDINALITY v(e,ord)
        WHERE e->>'type' IN ('가입 확정','탈퇴원 접수','사망 기록')), '[]') AS history,
      coalesce((SELECT NOT confirmed FROM public.dues_source_reviews
        WHERE kind='roles' AND (member_id=u.id OR member_id IS NULL)
          AND year=p.year AND reviewed_on <= p.as_of
        ORDER BY reviewed_on DESC, member_id NULLS LAST, id DESC LIMIT 1),false) AS "rolesUnconfirmed",
      ledger.id AS "ledgerReview", to_char(ledger.data_through,'YYYY-MM-DD') AS through,
      (${latestLedgerReviewSql("$2::date")}) AS "ledgerVerifiedThrough",
      (SELECT to_char(max(reviewed_on),'YYYY-MM-DD') FROM public.dues_source_reviews
        WHERE member_id=u.id AND kind='relink' AND year=p.year AND confirmed AND reviewed_on <= p.paid_through) AS "relinkedOn",
      coalesce((SELECT jsonb_agg(to_jsonb(rates)-'as_of') FROM rates WHERE rates.as_of=p.as_of),'[]') AS rates,
      coalesce((SELECT jsonb_agg(jsonb_build_object('role',r.role,'on',coalesce(r.term_from,r.observed_on),
        'until',r.term_to)) FROM public.dues_member_roles r WHERE r.member_id=u.id AND r.year=p.year
        AND r.role='명예회원' AND coalesce(r.term_from,r.observed_on) <= p.as_of),'[]') AS roles,
      NOT EXISTS (SELECT 1 FROM official) AS "officesUnconfirmed", offices.appointments,
      coalesce((SELECT jsonb_agg(jsonb_build_object('paidOn',r.received_on,'amount',a.amount,
        'createdAt',a.created_at AT TIME ZONE 'UTC') ORDER BY r.received_on DESC,a.id DESC)
        FROM public.payments a JOIN public.dues_receipts r ON r.id=a.dues_receipt_id
        WHERE a.user_id=u.id AND a.year=p.year AND a.type='연회비' AND a.status='ledger_staged'
          AND r.received_on <= p.paid_through
          AND NOT coalesce(a.dues_allocation_key=ANY($5::uuid[]),false)),'[]') AS payments
    FROM ${membersTable} u CROSS JOIN periods p LEFT JOIN ledger ON ledger.as_of=p.as_of
    LEFT JOIN offices ON offices.member_id=u.id AND offices.as_of=p.as_of
    WHERE ($1::uuid[] IS NULL OR u.id=ANY($1::uuid[]))`,
    [ids, on, days, paymentsThrough, excludedAllocations],
  );
  const members = rows.map(withAppointments);
  const prior = new Map(members.filter((r) => r.asOf === priorDay).map((r) => [r.id, r]));
  return members.filter((r) => r.asOf === on).map((r) => evaluateMember(r, prior.get(r.id)));
}

function eligibilityInput(row: Evidence): AnnualEligibilityInput {
  const on = row.asOf;
  const year = Number(on.slice(0, 4));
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
  if (
    row.status === "동문회 탈퇴자" &&
    on === koreaCalendarDay() &&
    !events.some((e) => e.type === "withdrawn")
  ) {
    events.push({ type: "withdrawn", on });
  }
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
  return {
    on,
    membership: {
      registeredOn: row.registeredOn,
      graduationOn: row.graduation?.trim().replace(/\./g, "-").replace(/-$/, "") ?? null,
      events,
    },
    honoraryMemberOnDate: honorary ? true : row.rolesUnconfirmed ? null : false,
    schedule,
    roles: row.rolesUnconfirmed || row.officesUnconfirmed ? null : roles,
    paymentsThrough: row.paymentsThrough,
    ledgerReviewed: row.ledgerReview !== null,
    payments:
      !relinkPending && (row.ledgerReview !== null || row.payments.length > 0)
        ? row.payments.map((p) => ({ ...p, year }))
        : null,
  };
}

export function evaluateMember(row: Evidence, prior?: Evidence) {
  const assessment = assessAnnualDues(eligibilityInput(row), prior && eligibilityInput(prior));
  const last = row.payments[0];
  const status: MembershipStatus = {
    on: row.asOf,
    year: assessment.year,
    tier:
      assessment.eligible === true
        ? "권리회원"
        : assessment.eligible === false
          ? "일반회원"
          : "등급 확인 필요",
    eligible: assessment.eligible,
    reason: assessment.reason,
    duesPending: row.rates.length === 0,
    firstAdmissionOn: assessment.membership.firstAdmissionOn,
    readmittedOn:
      assessment.membership.reason === "readmitted"
        ? assessment.membership.currentPeriodStart
        : null,
    isPaid:
      assessment.rate !== null &&
      assessment.paid !== null &&
      assessment.paid >= assessment.rate.annual,
    annualDues: assessment.rate?.annual ?? null,
    paidAmount: assessment.paid,
    dataThrough: row.through,
    ledgerVerifiedThrough: row.ledgerVerifiedThrough,
    lastPaidOn: last?.paidOn ?? null,
    currentYearPayment: last ? { createdAt: last.createdAt } : null,
  };
  return {
    id: row.id,
    activeRoles: row.rolesUnconfirmed
      ? []
      : row.roles
          .filter((role) => role.on <= row.asOf && (!role.until || role.until >= row.asOf))
          .map((role) => role.role),
    status,
    assessment,
    paymentCount: row.payments.length,
  };
}
