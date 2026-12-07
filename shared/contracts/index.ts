import { z } from "zod";
import { postDocumentSchema, type PostDocument } from "./post-document";
import { postTitleSchema, postImageUrlsSchema, checkPostAttachmentLimit } from "./post-input";
export * from "./post-document";

export * from "./notices";
export * from "./directory";
export * from "./post-management";
export * from "./comments";
export * from "./post-import";

export const PENDING_REGISTRATION_CONFLICT_REASONS = [
  "email_conflict",
  "phone_conflict",
  "alumni_claimed",
  "alumni_race",
  "not_found",
  "approval_cancelled",
  "reapplication",
] as const;

export type PendingRegistrationConflictReason =
  (typeof PENDING_REGISTRATION_CONFLICT_REASONS)[number];

export type PendingRegistrationUserData = {
  kakaoId: string;
  email: string;
  name: string;
  phoneNumber: string;
  profileImage: string | null;
  birthday: string | null;
  birthdayType: "SOLAR" | "LUNAR" | null;
  isLeapMonth: boolean | null;
  conflictReason: PendingRegistrationConflictReason;
  applicationVersion?: string;
  memberDetailsConsentVersion?: string;
  serviceTerms?: import("./member-registration").RegistrationTerms;
};

// Explicit wire contracts: JSON timestamps are strings, never persistence Dates.
export type ClientUser = {
  joinedAt: string | null;
  email: string;
  name: string;
  graduationYear: number | null;
  academicLabel: string | null;
  directoryDetails: Pick<import("./directory").DirectoryAlumni, "academicLabel" | "position">;
  isVerified: boolean | null;
  isAdmin: boolean | null;
  profileImage: string | null;
  phoneNumber: string | null;
  birthday: string | null;
  birthdayType: string | null;
  isLeapMonth: boolean | null;
  activityRegion: string | null;
  needsMemberDetails: boolean;
  affiliation: string | null;
  createdAt: string | null;
};

export type Category = {
  id: number;
  name: string;
  displayName: string;
  color: string | null;
  badgeVariant: string | null;
  isActive: boolean | null;
  sortOrder: number | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type Post = {
  id: number;
  title: string;
  content: PostDocument;
  categoryId: number | null;
  isAuthor: boolean;
  authorName: string | null;
  authorAffiliation: string | null;
  importData: import("./post-import").PostImportData | null;
  isPublished: boolean | null;
  isHidden: boolean;
  revision: number;
  eventType: import("./notices").NoticeType | null;
  imageUrls: string[] | null;
  createdAt: string | null;
  updatedAt: string | null;
  publishedAt: string | null;
};

export type PostWithCategory = Post & { category: Category };

export type PaymentSummary = {
  id: number;
  year: number;
  type: string;
  amount: number;
  status: string | null;
  receivedOn: string | null;
  createdAt: string | null;
};

export type AdminPendingRegistrationDto = {
  id: number;
  name: string;
  email: string;
  status: string | null;
  createdAt: string | null;
};
export type AdminPendingRegistrationUpdateResult =
  AdminPendingRegistrationDto | { deleted: true; id: number };
export const REGISTRATION_APPROVAL_STATUSES = ["pending", "approved", "rejected"] as const;
export type RegistrationApprovalStatus = (typeof REGISTRATION_APPROVAL_STATUSES)[number];

export type PendingRegistrationReviewStatus =
  | "ready"
  | "missing_data"
  | "no_match"
  | "multiple_matches"
  | "already_linked"
  | "account_conflict";

export type AdminAlumniRecordDto = {
  id: string;
  name: string;
  department: string | null;
  generation: string | null;
  admissionDate: string | null;
  graduationDate: string | null;
  mobile: string | null;
  group: string | null;
  status: string | null;
  alumniPosition: string | null;
  memo: string | null;
};

export type AdminApprovedMemberDto = Omit<AdminPendingRegistrationDto, "id"> & {
  id: string;
  isSelf?: boolean;
  recordType: "member";
  joinedAt: string | null;
  status: "approved";
  memberId: string;
  profile: Pick<
    ClientUser,
    "phoneNumber" | "profileImage" | "birthday" | "birthdayType" | "isLeapMonth" | "activityRegion"
  >;
  linkedAlumni: AdminAlumniRecordDto[];
};

export type AdminRegistrationListItem = AdminPendingRegistrationReviewDto | AdminApprovedMemberDto;

export type AdminPendingRegistrationReviewDto = AdminPendingRegistrationDto & {
  recordType: "registration";
  memberId: string | null;
  review: {
    checkedAt: string;
    applicantName: string;
    phoneNumber: string | null;
    reasonAtApplication: PendingRegistrationConflictReason | null;
    status: PendingRegistrationReviewStatus;
    accountConflicts: Array<"kakao" | "email" | "phone">;
    exactMatchCount: number;
    candidateCount: number;
    candidates: Array<
      AdminAlumniRecordDto & {
        nameMatches: boolean;
        phoneMatches: boolean;
        isLinked: boolean;
      }
    >;
  };
};

// Persistence IDs retain their existing range; editable fields share the API contract.
const pgIntegerSchema = z.number().min(-2147483648).max(2147483647).int();
export const insertPostSchema = z
  .object({
    title: postTitleSchema,
    content: postDocumentSchema,
    categoryId: pgIntegerSchema.nullable().optional(),
    isPublished: z.boolean().nullable().optional(),
    imageUrls: postImageUrlsSchema.nullable().optional(),
  })
  .superRefine((post, context) => checkPostAttachmentLimit(post, context));
export type InsertPost = z.infer<typeof insertPostSchema>;

// 활동 지역(시/도) 18개 — 온보딩·프로필 편집·서버 검증에서 공통 사용.
export const REGION_OPTIONS = [
  "서울특별시",
  "부산광역시",
  "대구광역시",
  "인천광역시",
  "광주광역시",
  "대전광역시",
  "울산광역시",
  "세종특별자치시",
  "경기도",
  "강원특별자치도",
  "충청북도",
  "충청남도",
  "전북특별자치도",
  "전라남도",
  "경상북도",
  "경상남도",
  "제주특별자치도",
  "해외",
] as const;
export const activityRegionSchema = z.enum(REGION_OPTIONS);

// 연회비 기준액(원). 권리회원 판정 안내 및 미납 표시에 사용.
export const ANNUAL_DUES = 50000;
export type MembershipTier = "권리회원" | "일반회원" | "등급 확인 필요";
export type MembershipStatus = {
  year: number;
  on: string;
  tier: MembershipTier;
  eligible: boolean | null;
  reason: string;
  firstAdmissionOn: string | null;
  readmittedOn: string | null;
  // Annual payment in full. Access is determined by eligible, including monthly dues and grace.
  isPaid: boolean;
  paidAmount: number | null;
  annualDues: number | null;
  lastPaidOn: string | null;
  dataThrough: string | null;
  // Global reconciled deposit cutoff, ISO day or a Korea timestamp when the source has a time.
  ledgerVerifiedThrough: string | null;
  currentYearPayment: { createdAt: string | null } | null;
};

export const KAKAO_GROUP_INVITE_ENDPOINT = "/api/membership/kakao-group";
export type KakaoGroupInvite = { url: string };

export const PROFILE_AFFILIATION_MAX_LENGTH = 100;

const profileAffiliationSchema = z
  .string()
  .trim()
  .max(PROFILE_AFFILIATION_MAX_LENGTH)
  .nullable()
  .transform((value) => value || null)
  .optional();

// 프로필에서 본인이 수정 가능한 항목만 허용 (이름·졸업년도 등 검증 항목 제외).
export const updateProfileSchema = z
  .object({
    affiliation: profileAffiliationSchema,
  })
  .refine((change) => change.affiliation !== undefined, "소속·직함을 입력해 주세요.");
export type UpdateProfile = z.infer<typeof updateProfileSchema>;
