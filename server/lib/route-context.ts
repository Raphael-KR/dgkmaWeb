import type { User } from "@shared/schema";
import { storage } from "../storage";
import { createRequireAdmin, type AdminUserLookup } from "../middleware/auth";
import {
  resolveKakaoOAuthConfig,
  resolveKakaoRegistrationTerms,
  type KakaoOAuthConfig,
} from "../integrations/kakao/kakao-oauth-config";
import {
  resolveKakaoAdminConfig,
  type KakaoAdminConfig,
} from "../integrations/kakao/kakao-admin-config";
import { unlinkKakaoUser as unlinkKakaoUserFromKakao } from "../integrations/kakao/kakao-unlink";
import { isConfiguredKakaoAdministrator } from "../integrations/kakao/kakao-admin-allowlist";
import {
  kakaoOAuthStateStore as postgresKakaoOAuthStateStore,
  type KakaoOAuthStateStore,
} from "../modules/identity/kakao-oauth-state";
import { createEventParseLimiter } from "../modules/events/event-parse-limiter";
import { createDefaultEventSourceReader } from "../modules/events/routes";

import { registeredRosterCount } from "../modules/registry/roster";
import { readCurrentOfficeLabels } from "../modules/registry/current-office-storage";
import {
  getOwnRegistrationDetails,
  saveKakaoApplicationSession,
  saveOwnRegistrationDetails,
} from "../modules/identity/member-registration-storage";

const memberRegistrationStorage = { getOwnRegistrationDetails, saveOwnRegistrationDetails };

export type RouteDependencies = {
  readCurrentOfficeLabels?: typeof readCurrentOfficeLabels;
  saveKakaoApplicationSession?: typeof saveKakaoApplicationSession;
  memberRegistrationStorage?: typeof memberRegistrationStorage;
  registeredRosterCount?: () => Promise<number>;
  getUserForAdmin?: AdminUserLookup;
  getKakaoOAuthConfig?: () => KakaoOAuthConfig;
  kakaoFetch?: typeof fetch;
  getKakaoAdminConfig?: () => KakaoAdminConfig;
  getAccountDeletionUser?: (userId: string) => Promise<User | undefined>;
  deleteUserAccount?: (
    user: Pick<User, "id" | "kakaoId" | "email">,
    beforeDelete?: (user: User) => Promise<void>,
  ) => Promise<void>;
  unlinkKakaoUser?: typeof unlinkKakaoUserFromKakao;
  pendingRegistrationStorage?: Partial<
    Pick<
      typeof storage,
      | "getPendingRegistrationReviews"
      | "rejectPendingRegistration"
      | "approvePendingRegistration"
      | "deleteRejectedRegistration"
      | "reopenPendingRegistration"
      | "cancelMemberApproval"
    >
  >;
  kakaoOAuthStateStore?: KakaoOAuthStateStore;
  kakaoAuthStorage?: Pick<
    typeof storage,
    | "getUser"
    | "getUserByEmail"
    | "getUserByKakaoId"
    | "getUserByNormalizedPhone"
    | "findAlumniByName"
    | "createUserWithAlumniClaim"
    | "createOrRefreshPendingRegistration"
    | "finalizeKakaoLogin"
  > &
    Partial<Pick<typeof storage, "getKakaoRegistrationHold">>;
  isKakaoAdministrator?: (kakaoId: string) => boolean;
};

export function createRouteContext(dependencies: RouteDependencies = {}) {
  const getUserForAdmin =
    dependencies.getUserForAdmin ?? ((userId: string) => storage.getUser(userId));
  const requireAdmin = createRequireAdmin(getUserForAdmin);
  const getKakaoOAuthConfig = dependencies.getKakaoOAuthConfig ?? (() => resolveKakaoOAuthConfig());
  const getRegistrationTerms = dependencies.getKakaoOAuthConfig
    ? () => getKakaoOAuthConfig().registrationTerms
    : resolveKakaoRegistrationTerms;
  const kakaoFetch = dependencies.kakaoFetch ?? fetch;
  const kakaoAuthStorage = dependencies.kakaoAuthStorage ?? storage;
  const getKakaoRegistrationHold = dependencies.kakaoAuthStorage
    ? (dependencies.kakaoAuthStorage.getKakaoRegistrationHold ?? (async () => undefined))
    : storage.getKakaoRegistrationHold.bind(storage);
  const pendingRegistrationStorage = {
    getPendingRegistrationReviews:
      dependencies.pendingRegistrationStorage?.getPendingRegistrationReviews ??
      storage.getPendingRegistrationReviews.bind(storage),
    rejectPendingRegistration:
      dependencies.pendingRegistrationStorage?.rejectPendingRegistration ??
      storage.rejectPendingRegistration.bind(storage),
    approvePendingRegistration:
      dependencies.pendingRegistrationStorage?.approvePendingRegistration ??
      storage.approvePendingRegistration.bind(storage),
    deleteRejectedRegistration:
      dependencies.pendingRegistrationStorage?.deleteRejectedRegistration ??
      storage.deleteRejectedRegistration.bind(storage),
    reopenPendingRegistration:
      dependencies.pendingRegistrationStorage?.reopenPendingRegistration ??
      storage.reopenPendingRegistration.bind(storage),
    cancelMemberApproval:
      dependencies.pendingRegistrationStorage?.cancelMemberApproval ??
      storage.cancelMemberApproval.bind(storage),
  };
  const kakaoOAuthStateStore = dependencies.kakaoOAuthStateStore ?? postgresKakaoOAuthStateStore;
  const getKakaoAdminConfig = dependencies.getKakaoAdminConfig ?? (() => resolveKakaoAdminConfig());
  const isKakaoAdministrator = dependencies.isKakaoAdministrator ?? isConfiguredKakaoAdministrator;
  const getAccountDeletionUser =
    dependencies.getAccountDeletionUser ?? ((userId: string) => storage.getUser(userId));
  const deleteUserAccount =
    dependencies.deleteUserAccount ??
    ((user: Pick<User, "id" | "kakaoId" | "email">, beforeDelete?: (user: User) => Promise<void>) =>
      storage.deleteUserAccount(user, beforeDelete));
  const unlinkKakaoUser = dependencies.unlinkKakaoUser ?? unlinkKakaoUserFromKakao;
  const readSources = createDefaultEventSourceReader();
  const eventParseLimiter = createEventParseLimiter({ windowMs: 60_000, max: 10 });
  const eventParseTimeoutMs = 60_000;

  return {
    readCurrentOfficeLabels: dependencies.readCurrentOfficeLabels ?? readCurrentOfficeLabels,
    saveKakaoApplicationSession:
      dependencies.saveKakaoApplicationSession ?? saveKakaoApplicationSession,
    memberRegistrationStorage: dependencies.memberRegistrationStorage ?? memberRegistrationStorage,
    getRegistrationTerms,
    requireAdmin,
    getKakaoOAuthConfig,
    kakaoFetch,
    kakaoAuthStorage,
    getKakaoRegistrationHold,
    pendingRegistrationStorage,
    registeredRosterCount: dependencies.registeredRosterCount ?? registeredRosterCount,
    kakaoOAuthStateStore,
    getKakaoAdminConfig,
    isKakaoAdministrator,
    getAccountDeletionUser,
    deleteUserAccount,
    unlinkKakaoUser,
    readSources,
    eventParseLimiter,
    eventParseTimeoutMs,
  };
}

export type RouteContext = ReturnType<typeof createRouteContext>;
