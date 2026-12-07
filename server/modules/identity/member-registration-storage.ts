import {
  MEMBER_CONFIRMATION_VERSION,
  REGISTRATION_CONSENT_VERSION,
  memberDetailsVersionFor,
  type RegistrationDetails,
  type RegistrationTerms,
  type AdmissionRecord,
} from "@shared/contracts/member-registration";
import { regionFromResidenceAddress } from "@shared/domain/residence-address";
import { users } from "@shared/schema";
import { and, eq, sql, type SQL } from "drizzle-orm";
import { db } from "../../db";
import type { KakaoOAuthGeneration } from "./kakao-identity";
import {
  assertKakaoOAuthGenerationActive,
  lockRegistrationIdentities,
} from "./registration-support";

export async function saveKakaoApplicationSession(
  generation: KakaoOAuthGeneration,
  save: () => Promise<void>,
) {
  await db.transaction(async (tx) => {
    await lockRegistrationIdentities(tx, generation.kakaoId, generation.email);
    await assertKakaoOAuthGenerationActive(tx, generation);
    await save();
  });
}

export function admissionRecord(
  applicationVersion: string,
  consentVersion: string,
  method: AdmissionRecord["method"],
  submittedAt?: Date,
  serviceTerms?: RegistrationTerms,
) {
  const submitted = submittedAt
    ? sql`${submittedAt.toISOString()}::timestamptz`
    : sql`transaction_timestamp()`;
  return sql<AdmissionRecord>`jsonb_build_object(
    'submittedAt', ${submitted}, 'applicationVersion', ${applicationVersion}::text,
    'consentVersion', ${consentVersion}::text, 'confirmedAt', statement_timestamp(),
    'method', ${method}::text
  ) || ${JSON.stringify(serviceTerms ? { serviceTerms } : {})}::jsonb`;
}

export function confirmedMemberDetails(details: RegistrationDetails, terms: RegistrationTerms) {
  const activityRegion = regionFromResidenceAddress(details.residenceAddress);
  if (!activityRegion) throw new Error("unrecognized_residence_region");
  return {
    ...details,
    activityRegion,
    memberDetailsVersion: memberDetailsVersionFor(terms),
    memberDetailsConfirmedAt: sql`statement_timestamp()`,
  };
}

function withServiceTerms(record: SQL, terms: RegistrationTerms) {
  const current = sql`${JSON.stringify(terms)}::jsonb`;
  return sql`(${record}) || CASE
    WHEN ${record}->'serviceTerms' IS NOT NULL AND ${record}->'serviceTerms' IS DISTINCT FROM ${current}
    THEN jsonb_build_object('previousServiceTerms', coalesce(${record}->'previousServiceTerms', '[]'::jsonb)
      || jsonb_build_array(${record}->'serviceTerms'))
    ELSE '{}'::jsonb END || jsonb_build_object('serviceTerms', ${current})`;
}

const verifiedMember = (userId: string) =>
  and(eq(users.id, userId), eq(users.isVerified, true), eq(users.alumniStatus, "가입 완료"));

export async function getOwnRegistrationDetails(userId: string) {
  const [result] = await db
    .select({
      birthDate: users.birthDate,
      residenceAddress: users.residenceAddress,
      confirmedAt: users.memberDetailsConfirmedAt,
    })
    .from(users)
    .where(verifiedMember(userId));
  if (!result) return undefined;
  const { birthDate, residenceAddress, confirmedAt } = result;
  return {
    details:
      birthDate && residenceAddress && confirmedAt
        ? { birthDate, residenceAddress, confirmedAt }
        : null,
  };
}

export async function saveOwnRegistrationDetails(
  userId: string,
  details: RegistrationDetails,
  terms: RegistrationTerms,
) {
  // An existing member who confirms their details today did not submit a new application.
  const confirmation = sql`jsonb_build_object('method', 'existing_member', 'detailsConfirmedAt',
    statement_timestamp(), 'applicationVersion', ${MEMBER_CONFIRMATION_VERSION}::text,
    'consentVersion', ${REGISTRATION_CONSENT_VERSION}::text)`;
  const [updated] = await db
    .update(users)
    .set({
      ...confirmedMemberDetails(details, terms),
      admissionRecord: withServiceTerms(
        sql`coalesce(${users.admissionRecord}, ${confirmation})`,
        terms,
      ),
      updatedAt: new Date(),
    })
    .where(verifiedMember(userId))
    .returning({ activityRegion: users.activityRegion });
  return updated;
}
