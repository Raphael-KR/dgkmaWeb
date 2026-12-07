import { z } from "zod";
import type { ClientUser, MembershipStatus, PaymentSummary } from "./index";
import type { DirectoryAlumni } from "./directory";
import { profileAffiliationSchema } from "./member-profile";
import { registrationDetailsSchema } from "./member-registration";

export const accountFields = {
  name: "이름",
  email: "이메일",
  phoneNumber: "연락처",
  profileImage: "프로필 사진",
  kakaoBirthday: "카카오 생일",
  birthDate: "양력 생년월일",
  residenceAddress: "현재 주소",
  activityRegion: "소속 지부",
  affiliation: "직장·직함",
  joinedAt: "홈페이지 가입일",
  alumniPosition: "본회 직책",
  regionalAssociationPosition: "지역 한의사회 직책",
} as const;
export type AccountField = keyof typeof accountFields;
export type AccountChange = {
  id: number;
  changedAt: string;
  actorKind: "self" | "admin" | "system";
  actorName: string | null;
  fields: AccountField[];
};
export type AccountHistoryPage = { entries: AccountChange[]; next: number | null };
export const OWN_HISTORY_ENDPOINT = "/api/users/me/account-history";

export type ProfileAccount = Pick<
  ClientUser,
  | "name"
  | "profileImage"
  | "academicLabel"
  | "activityRegion"
  | "affiliation"
  | "email"
  | "phoneNumber"
  | "joinedAt"
>;
export type ManagedAccount = {
  account: ProfileAccount;
  positions: Pick<DirectoryAlumni, "position" | "regionalAssociationPosition">;
  membership: MembershipStatus;
  payments: PaymentSummary[];
  status: string;
  hasAccount: boolean;
  birthDate: string | null;
  residenceAddress: string | null;
};

// Only these three fields may be corrected. Compare the values the administrator saw
// before writing, so two open editors cannot silently replace one another's work.
const change = <T extends z.ZodTypeAny>(value: T) =>
  z.object({ from: value.nullable(), to: value }).strict();
export const accountCorrectionSchema = z
  .object({
    birthDate: change(registrationDetailsSchema.shape.birthDate).optional(),
    residenceAddress: change(registrationDetailsSchema.shape.residenceAddress).optional(),
    affiliation: change(profileAffiliationSchema).optional(),
  })
  .strict()
  .refine((input) => Object.values(input).some(Boolean), "수정할 항목을 선택해 주세요.");
