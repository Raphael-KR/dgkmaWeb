import type {
  User,
  InsertUser,
  AlumniRecord,
  PendingRegistration,
  InsertPendingRegistration,
  PendingRegistrationUserData,
} from "@shared/schema";
import type { AdminRegistrationListItem, RegistrationApprovalStatus } from "@shared/contracts";
import type { DirectoryResult } from "@shared/contracts/directory";
import type { MembershipApplication } from "@shared/contracts/member-registration";

export type PendingRegistrationReviewInput = Omit<InsertPendingRegistration, "userData"> & {
  userData: PendingRegistrationUserData;
};

export type CreateOrRefreshPendingRegistrationResult =
  { kind: "pending"; registration: PendingRegistration } | { kind: "registered"; user: User };

export interface RegistryStorageContract {
  // Activate a pre-registered identity and claim its roster record in one transaction.
  createUserWithAlumniClaim(
    user: InsertUser,
    name: string,
    phoneNumber: string,
    oauthStartedAt?: Date,
    application?: MembershipApplication,
  ): Promise<User | undefined>;
  getAlumniRecordByUserId(userId: string): Promise<AlumniRecord | undefined>;
  findAlumniByName(name: string): Promise<AlumniRecord[]>;
  findAlumniByNameOrAlias(name: string): Promise<AlumniRecord[]>;
  getDirectoryAlumni(viewer: User, q?: string, management?: boolean): Promise<DirectoryResult>;
  getPendingRegistrations(status?: "pending" | "rejected"): Promise<PendingRegistration[]>;
  getKakaoRegistrationHold(kakaoId: string): Promise<PendingRegistration | undefined>;
  getPendingRegistrationReviews(
    status?: RegistrationApprovalStatus,
  ): Promise<AdminRegistrationListItem[]>;
  createOrRefreshPendingRegistration(
    registration: PendingRegistrationReviewInput,
    oauthStartedAt: Date,
  ): Promise<CreateOrRefreshPendingRegistrationResult>;
  rejectPendingRegistration(id: number, actorId: string): Promise<PendingRegistration | undefined>;
  deleteRejectedRegistration(
    id: number,
    beforeDelete: (registration: PendingRegistration) => Promise<void>,
    actorId: string,
  ): Promise<{ id: number } | undefined>;
  reopenPendingRegistration(id: number, actorId: string): Promise<PendingRegistration | undefined>;
  cancelMemberApproval(userId: string, actorId: string): Promise<PendingRegistration | undefined>;
  approvePendingRegistration(id: number, actorId: string): Promise<PendingRegistration | undefined>;
}
