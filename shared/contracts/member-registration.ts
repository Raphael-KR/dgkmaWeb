import { z } from "zod";
import { koreaCalendarDay } from "../domain/korea-date";
import { regionFromResidenceAddress, residenceAddressHint } from "../domain/residence-address";

export const APPLICATION_VERSION = "2026-12-06-v1";
export const MEMBER_CONFIRMATION_VERSION = "2026-12-06-existing-v1";
export const REGISTRATION_CONSENT_VERSION = "2026-12-06-v1";
const agreedTermSchema = z.object({
  tag: z.string().min(1),
  agreed: z.literal(true),
  agreedAt: z.string().datetime({ offset: true }),
});
export const registrationTermsSchema = z.object({
  bylaws: agreedTermSchema,
  privacy: agreedTermSchema,
  seoulRoster: agreedTermSchema,
});
export type RegistrationTerms = z.infer<typeof registrationTermsSchema>;
export type RegistrationTermTags = Record<keyof RegistrationTerms, string>;
export function registrationTermTags(setting?: string) {
  const tags = setting?.split(",").map((tag) => tag.trim());
  if (
    !tags ||
    tags.length !== 3 ||
    new Set(tags).size !== 3 ||
    tags.some((tag) => !/^[a-zA-Z0-9_-]{1,128}$/.test(tag))
  )
    return;
  return { bylaws: tags[0], privacy: tags[1], seoulRoster: tags[2] };
}

export function matchesRegistrationTerms(
  proof: RegistrationTerms | undefined,
  tags: RegistrationTermTags | undefined,
): proof is RegistrationTerms {
  return Boolean(
    tags &&
    proof &&
    registrationTermsSchema.safeParse(proof).success &&
    proof.bylaws.tag === tags.bylaws &&
    proof.privacy.tag === tags.privacy &&
    proof.seoulRoster.tag === tags.seoulRoster,
  );
}

// Kakao tags cannot contain "|". A new form or any revised term needs a new confirmation.
export function memberDetailsVersionFor(terms: RegistrationTerms): string {
  return [
    REGISTRATION_CONSENT_VERSION,
    terms.bylaws.tag,
    terms.privacy.tag,
    terms.seoulRoster.tag,
  ].join("|");
}

export function needsMemberConfirmation(
  member: { memberDetailsConfirmedAt?: Date | null; memberDetailsVersion?: string | null },
  sessionTerms: RegistrationTerms | undefined,
  requiredTags: RegistrationTermTags | undefined,
): boolean {
  if (!requiredTags) return false;
  return (
    !matchesRegistrationTerms(sessionTerms, requiredTags) ||
    !member.memberDetailsConfirmedAt ||
    member.memberDetailsVersion !== memberDetailsVersionFor(sessionTerms)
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
      .max(300, "주소는 300자까지 입력할 수 있습니다.")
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
  })
  .strict();

export type RegistrationDetails = z.infer<typeof registrationDetailsSchema>;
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
export type RegistrationSuggestion = { suggestedBirthDate?: string; suggestedAddress?: string };
