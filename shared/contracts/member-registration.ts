import { z } from "zod";
import { koreaCalendarDay } from "../domain/korea-date";
import { profileAffiliationSchema } from "./member-profile";
import {
  MAX_RESIDENCE_ADDRESS_LENGTH,
  regionFromResidenceAddress,
  residenceAddressHint,
} from "../domain/residence-address";

export const APPLICATION_VERSION = "2026-12-06-v1";
export const MEMBER_CONFIRMATION_VERSION = "2026-12-06-existing-v1";
export const REGISTRATION_CONSENT_VERSION = "2026-12-07-v1";
const kakaoTermTag = /^[a-zA-Z0-9_-]{1,128}$/;
const agreedTermSchema = z.object({
  tag: z.string().min(1),
  agreed: z.literal(true),
  agreedAt: z.string().datetime({ offset: true }),
});
export const registrationTermsSchema = z.object({
  bylaws: agreedTermSchema,
  privacy: agreedTermSchema,
});
export type RegistrationTerms = z.infer<typeof registrationTermsSchema>;
export type RegistrationTermTags = Record<keyof RegistrationTerms, string>;
export function registrationTermTags(setting?: string): RegistrationTermTags | undefined {
  const tags = setting?.split(",").map((tag) => tag.trim());
  // Older configurations have a third, unused tag.
  if (!tags || tags.length < 2 || tags.length > 3) return;
  const [bylaws, privacy] = tags;
  if (bylaws === privacy || !kakaoTermTag.test(bylaws) || !kakaoTermTag.test(privacy)) return;
  return { bylaws, privacy };
}

export function currentRegistrationTerms(
  proof: unknown,
  tags: RegistrationTermTags | undefined,
): RegistrationTerms | undefined {
  if (!tags) return;
  const terms = registrationTermsSchema.safeParse(proof).data;
  if (terms && terms.bylaws.tag === tags.bylaws && terms.privacy.tag === tags.privacy) return terms;
}

// Kakao tags cannot contain "|". A new form or any revised term needs a new confirmation.
export function memberDetailsVersionFor(terms: RegistrationTerms): string {
  return [REGISTRATION_CONSENT_VERSION, terms.bylaws.tag, terms.privacy.tag].join("|");
}

function matchesMemberDetailsVersion(stored: string | null | undefined, terms: RegistrationTerms) {
  const current = memberDetailsVersionFor(terms);
  if (stored === current) return true;
  // Keep an existing confirmation when only the retired trailing tag was removed.
  return Boolean(
    stored?.startsWith(current + "|") && kakaoTermTag.test(stored.slice(current.length + 1)),
  );
}

export function needsMemberConfirmation(
  member: { memberDetailsConfirmedAt?: Date | null; memberDetailsVersion?: string | null },
  sessionTerms: RegistrationTerms | undefined,
  requiredTags: RegistrationTermTags | undefined,
): boolean {
  if (!requiredTags) return false;
  const terms = currentRegistrationTerms(sessionTerms, requiredTags);
  return (
    !terms ||
    !member.memberDetailsConfirmedAt ||
    !matchesMemberDetailsVersion(member.memberDetailsVersion, terms)
  );
}

export const memberBirthDateSchema = z
  .string()
  .date("양력 생년월일을 연월일까지 입력해 주세요.")
  .refine((day) => day >= "0001-01-01" && day <= koreaCalendarDay(), "생년월일을 확인해 주세요.");

export const registrationDetailsSchema = z
  .object({
    birthDate: memberBirthDateSchema,
    residenceAddress: z
      .string()
      .trim()
      .min(3, "현재 주소를 입력해 주세요.")
      .max(
        MAX_RESIDENCE_ADDRESS_LENGTH,
        `주소는 ${MAX_RESIDENCE_ADDRESS_LENGTH}자까지 입력할 수 있습니다.`,
      )
      .refine(
        (address) =>
          Array.from(address).every((character) => {
            const code = character.charCodeAt(0);
            return code >= 32 && (code < 127 || code > 159);
          }),
        "주소를 한 줄로 입력해 주세요.",
      )
      .refine((address) => regionFromResidenceAddress(address) !== null, residenceAddressHint),
  })
  .strict();

export const membershipApplicationSchema = z
  .object({
    details: registrationDetailsSchema.optional(),
  })
  .strict();

export const memberRegistrationUpdateSchema = z
  .object({
    details: registrationDetailsSchema,
    affiliation: profileAffiliationSchema.optional(),
    expected: registrationDetailsSchema
      .extend({ affiliation: profileAffiliationSchema.optional() })
      .optional(),
  })
  .strict();

export type RegistrationDetails = z.infer<typeof registrationDetailsSchema>;
export const MEMBER_DETAILS_ENDPOINT = "/api/users/registration-details";
export const OWN_BIRTH_DATE_ENDPOINT = `${MEMBER_DETAILS_ENDPOINT}?field=birthDate`;
export type OwnBirthDate = { birthDate: string | null };
// Constructed on the server from the applicant's final submission and Kakao's own response.
export type MembershipApplication = {
  applicationVersion: string;
  consentVersion: string;
  serviceTerms: RegistrationTerms;
  details?: RegistrationDetails;
};
export type AdmissionRecord = {
  submittedAt?: string;
  applicationVersion: string;
  consentVersion: string;
  confirmedAt?: string;
  detailsConfirmedAt?: string;
  method: "automatic" | "administrator" | "existing_member";
  serviceTerms?: RegistrationTerms;
};
export type OwnRegistration = {
  details: { birthDate: string; residenceAddress: string; confirmedAt: string } | null;
  hasCurrentTerms: boolean;
  termsAvailable: boolean;
};
export type RegistrationSuggestion = { suggestedBirthDate: string; convertedFromLunar?: true };
