import { z } from "zod";

type MembershipEvent = {
  // Effective Korean calendar date; on the same day use occurrence order.
  on: string;
  type: "approved" | "withdrawn" | "deceased";
};

export type AssociationMembershipHistory = {
  registeredOn: string | null;
  // The roster may supply a year, a month or an exact graduation date.
  graduationOn: string | null;
  events: readonly MembershipEvent[];
};

type MembershipPeriod = {
  status: "active" | "inactive" | "unknown";
  currentPeriodStart: string | null;
  firstAdmissionOn: string | null;
  reason: string;
};

const approvalBasedRegistrationFrom = "2027-01-01";
const calendarDay = z.string().date();

function isRosterDate(value: string): boolean {
  if (/^\d{4}$/.test(value)) return true;
  if (/^\d{4}-\d{2}$/.test(value)) return calendarDay.safeParse(value + "-01").success;
  return calendarDay.safeParse(value).success;
}

export function associationMembershipOn(
  { registeredOn, graduationOn, events }: AssociationMembershipHistory,
  on: string,
): MembershipPeriod {
  const period: MembershipPeriod = {
    status: "inactive",
    currentPeriodStart: null,
    firstAdmissionOn: null,
    reason: "not_admitted",
  };
  if (
    !calendarDay.safeParse(on).success ||
    (registeredOn !== null && !calendarDay.safeParse(registeredOn).success) ||
    events.some((e) => !calendarDay.safeParse(e.on).success)
  ) {
    return { ...period, status: "unknown", reason: "invalid_event_or_assessment_date" };
  }

  const existing = registeredOn !== null && registeredOn < approvalBasedRegistrationFrom;
  if (existing && graduationOn && isRosterDate(graduationOn)) {
    const dayAtRosterPrecision = on.slice(0, graduationOn.length);
    if (dayAtRosterPrecision < graduationOn) return { ...period, reason: "before_graduation" };
    period.firstAdmissionOn = graduationOn;
    if (dayAtRosterPrecision === graduationOn && graduationOn.length < on.length) {
      period.status = "unknown";
      period.reason = "graduation_day_unknown";
    } else {
      period.status = "active";
      period.currentPeriodStart = graduationOn;
      period.reason = "graduated";
    }
  } else if (existing && registeredOn <= on) {
    period.status = "active";
    period.reason = "on_roster";
  } else if (registeredOn === null || existing) {
    period.status = "unknown";
    period.reason = "membership_unconfirmed";
  }

  let withdrawn = false;
  for (const event of [...events].sort((a, b) => a.on.localeCompare(b.on))) {
    if (event.on > on) break;
    if (event.type === "deceased") {
      return { ...period, status: "inactive", currentPeriodStart: null, reason: "deceased" };
    }
    if (event.type === "withdrawn") {
      withdrawn = true;
      period.status = "inactive";
      period.currentPeriodStart = null;
      period.reason = "withdrawn";
    } else if (period.status !== "active") {
      if (!existing && registeredOn !== null && !withdrawn) period.firstAdmissionOn = event.on;
      period.status = "active";
      period.currentPeriodStart = event.on;
      period.reason = withdrawn ? "readmitted" : "approved";
    }
  }
  return period;
}
