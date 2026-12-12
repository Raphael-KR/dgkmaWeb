import { z } from "zod";
import type { ClientUser, MembershipStatus, PaymentSummary } from "./index";
import type { DirectoryAlumni } from "./directory";
import { profileAffiliationSchema } from "./member-profile";
import { registrationDetailsSchema } from "./member-registration";

// Only these keys may appear in a member's own history. Older entries keep their display keys.
export const memberAccountFields = {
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
  phone_number: "연락처",
  profile_image: "프로필 사진",
  birthday: "카카오 생일",
  birthday_type: "카카오 생일 역법",
  is_leap_month: "카카오 생일 윤달",
  birth_date: "양력 생년월일",
  residence_address: "현재 주소",
  activity_region: "소속 지부",
  affiliation_title: "직함",
  joined_at: "홈페이지 가입일",
  alumni_position: "본회 직책",
  regional_association_position: "지역 한의사회 직책",
  alumni_name: "명부 성명",
  alumni_mobile: "명부 휴대전화",
  alumni_status: "회원 상태",
  department: "학과",
  generation: "졸업기수",
  admission_date: "입학일",
  graduation_date: "졸업일",
  graduation_year: "졸업연도",
  member_details_confirmed_at: "기본정보 확인 일시",
  admission_record: "입회 신청 기록",
};

export const accountFields: Readonly<Record<string, string>> = {
  ...memberAccountFields,
  id: "동문 식별번호",
  kakao_id: "카카오 연결",
  kakao_sync_enabled: "카카오 동기화",
  is_verified: "승인 여부",
  is_admin: "관리자 권한",
  alumni_group: "명부 그룹",
  alumni_memo: "명부 메모",
  membership_history: "회원 상태 이력",
  member_details_version: "신상정보 동의 버전",
  created_at: "등록 시각",
  updated_at: "수정 시각",
};

export const accountOperations = { insert: "등록", update: "수정", delete: "삭제" };
export const accountSources = {
  legacy: "이전 기록",
  profile: "홈페이지",
  kakao: "카카오 로그인",
  registration: "가입 처리",
  admin: "관리자 정정",
  review: "가입 심사",
  cli: "사무국 CLI",
  manual_sql: "사무국 SQL",
  sql: "직접 SQL",
};
export type AccountSource = keyof typeof accountSources;
export type AccountChange = {
  id: number;
  changedAt: string;
  actorKind: "self" | "admin" | "system";
  actorName: string | null;
  operation: keyof typeof accountOperations;
  fields: string[];
  source?: AccountSource;
  reason?: string | null;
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
const reasonControlCharacters = new RegExp("[\\p{Cc}\\p{Zl}\\p{Zp}]", "u");
export const correctionReasonSchema = z
  .string()
  .refine((value) => !reasonControlCharacters.test(value), "정정 사유는 한 줄로 입력해 주세요.")
  .transform((value) => value.trim())
  .refine((value) => value.length > 0, "정정 사유를 입력해 주세요.")
  .refine((value) => Array.from(value).length <= 200, "정정 사유는 200자까지 입력해 주세요.");

export const accountCorrectionSchema = z
  .object({
    reason: correctionReasonSchema,
    birthDate: change(registrationDetailsSchema.shape.birthDate).optional(),
    residenceAddress: change(registrationDetailsSchema.shape.residenceAddress).optional(),
    affiliation: change(profileAffiliationSchema).optional(),
  })
  .strict()
  .refine(
    ({ birthDate, residenceAddress, affiliation }) =>
      [birthDate, residenceAddress, affiliation].some((field) => field && field.from !== field.to),
    "실제로 변경된 항목이 없습니다.",
  );
