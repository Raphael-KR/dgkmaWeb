import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import session from "express-session";
import { kakaoLoginUpdates, type KakaoMemberLogin } from "../kakao-login-updates";

import type { AlumniRecord, User } from "@shared/schema";
import type { RegistrationTerms } from "@shared/contracts/member-registration";
import { type KakaoOAuthConfig } from "../../../integrations/kakao/kakao-oauth-config";
import type { PendingRegistrationReviewInput } from "../../../storage";
import { registerRoutes, type RouteDependencies } from "../../../routes";
import { createVerifiedSessionGuard } from "../../../middleware/auth";
import type { KakaoOAuthStateBinding, KakaoOAuthStateStore } from "../kakao-oauth-state";
import { KAKAO_OAUTH_STATE_TTL_MS } from "../kakao-oauth-state";

export const termTags = { bylaws: "bylaws_v1", privacy: "privacy_v1" };
const agreedAt = "2026-07-12T00:00:00Z";
export const termProof = {
  bylaws: { tag: termTags.bylaws, agreed: true, agreedAt },
  privacy: { tag: termTags.privacy, agreed: true, agreedAt },
} satisfies RegistrationTerms;
export function kakaoTermsResponse(id: number | string, tags = termTags) {
  return Response.json({
    id,
    service_terms: Object.values(tags).map((tag) => ({
      tag,
      agreed: true,
      required: true,
      agreed_at: agreedAt,
    })),
  });
}
export const registrationDetails = {
  birthDate: "1999-03-01",
  residenceAddress: "경기 성남시 분당구 판교역로 231",
};
export const config: KakaoOAuthConfig = {
  environment: "development",
  registrationTerms: termTags,
  restApiKey: "route-rest-key",
  clientSecret: "route-client-secret",
  redirectUri: "https://dev.example/kakao-callback",
};

type KakaoAuthStorage = NonNullable<RouteDependencies["kakaoAuthStorage"]>;

export const newKakaoUserInfo = {
  id: 987654321,
  kakao_account: {
    email: "new-member@example.com",
    is_email_verified: true,
    name: "김동문",
    phone_number: "+82 10-9876-5432",
  },
};

export function takeKakaoResponse(responses: Response[]): Response {
  const response = responses.shift();
  assert.ok(response, "unexpected Kakao fetch call");
  return response;
}

export function kakaoResponses(userInfo = newKakaoUserInfo, agreedTags = termTags) {
  const responses = [
    new Response(JSON.stringify({ access_token: "test-access-token" })),
    new Response(JSON.stringify(userInfo)),
    kakaoTermsResponse(userInfo.id, agreedTags),
  ];
  return async () => takeKakaoResponse(responses);
}

export const alumniRecord: AlumniRecord = {
  id: "00000000-0000-4000-8000-000000000041",
  generation: "20",
  name: "김동문",
  admissionDate: "1999-03-01",
  graduationDate: "2005-02-28",
  mobile: "010-9876-5432",
  status: null,
  hasAccount: false,
};

export const createdUser: User = {
  id: "00000000-0000-4000-8000-000000000041",
  kakaoId: "987654321",
  email: "new-member@example.com",
  name: "김동문",
  graduationYear: 2005,
  generation: alumniRecord.generation,
  admissionDate: alumniRecord.admissionDate,
  department: null,
  graduationDate: alumniRecord.graduationDate,
  alumniPosition: null,
  regionalAssociationPosition: null,
  isVerified: true,
  isAdmin: false,
  kakaoSyncEnabled: true,
  profileImage: null,
  phoneNumber: "+82 10-9876-5432",
  birthday: null,
  birthdayType: null,
  isLeapMonth: null,
  memberDetailsConfirmedAt: null,
  memberDetailsVersion: null,
  activityRegion: null,
  affiliation: null,
  joinedAt: null,
  createdAt: new Date("2026-07-12T00:00:00.000Z"),
  updatedAt: new Date("2026-07-12T00:00:00.000Z"),
};

export function finalizeKakaoLoginDouble(
  user: User = createdUser,
  onUpdate?: (updates: Partial<User>) => void,
) {
  return async (userId: string, login: KakaoMemberLogin, saveSession: () => Promise<void>) => {
    assert.equal(userId, user.id);
    assert.equal(login.kakaoId, user.kakaoId);
    const updates = kakaoLoginUpdates(user, login);
    if (Object.keys(updates).length) onUpdate?.(updates);
    await saveSession();
    return { ...user, ...updates };
  };
}

export function kakaoAuthStorageDouble(overrides: Partial<KakaoAuthStorage> = {}) {
  return {
    getUser: async () => createdUser,
    getUserByEmail: async () => undefined,
    getUserByKakaoId: async () => undefined,
    getUserByNormalizedPhone: async () => undefined,
    findAlumniByName: async () => [],
    createUserWithAlumniClaim: async () => createdUser,
    finalizeKakaoLogin: finalizeKakaoLoginDouble(),
    createOrRefreshPendingRegistration: async (registration: PendingRegistrationReviewInput) => ({
      kind: "pending" as const,
      registration: {
        id: 1,
        ...registration,
        status: "pending",
        createdAt: new Date(),
      },
    }),
    ...overrides,
  } satisfies KakaoAuthStorage;
}

function kakaoOAuthStateStoreDouble(): KakaoOAuthStateStore {
  const bindings = new Map<string, KakaoOAuthStateBinding>();
  return {
    issue: async (binding) => {
      const startedAt = binding.startedAt ?? new Date();
      const issued = {
        ...binding,
        startedAt,
        expiresAt: binding.expiresAt ?? new Date(startedAt.getTime() + KAKAO_OAUTH_STATE_TTL_MS),
      };
      bindings.set(binding.sessionBindingHash, issued);
      return issued;
    },
    consume: async ({ stateHash, sessionBindingHash, startedAt }) => {
      const binding = bindings.get(sessionBindingHash);
      if (
        !binding ||
        binding.stateHash !== stateHash ||
        binding.startedAt.getTime() !== startedAt.getTime() ||
        binding.expiresAt.getTime() <= Date.now()
      ) {
        return false;
      }
      bindings.delete(sessionBindingHash);
      return true;
    },
  };
}

export async function startServer(
  dependencies: RouteDependencies,
  options: {
    failStartSessionSave?: boolean;
    synchronizeAuthorizeRequests?: boolean;
    enforceMemberConfirmation?: boolean;
  } = {},
) {
  const app = express();
  const kakaoOAuthStateStore = dependencies.kakaoOAuthStateStore ?? kakaoOAuthStateStoreDouble();
  app.use(express.json());
  app.use(session({ secret: "test-session-secret", resave: false, saveUninitialized: false }));
  const authStorage = dependencies.kakaoAuthStorage;
  if (options.enforceMemberConfirmation && authStorage) {
    app.use(
      ["/api", "/objects"],
      createVerifiedSessionGuard(
        (id) => authStorage.getUser(id),
        () => dependencies.getKakaoOAuthConfig?.().registrationTerms,
      ),
    );
  }
  if (options.failStartSessionSave) {
    app.use("/api/auth/kakao/start", (req, _res, next) => {
      const originalSave = req.session.save.bind(req.session);
      let failed = false;
      req.session.save = (callback) => {
        if (!failed) {
          failed = true;
          callback?.(new Error("forced session save failure"));
          return req.session;
        }
        return originalSave(callback);
      };
      next();
    });
  }
  app.post("/__test/admin-session", (req, res) => {
    req.session.userId = "00000000-0000-4000-8000-000000000001";
    res.json({ ok: true });
  });
  if (options.synchronizeAuthorizeRequests) {
    let arrivals = 0;
    let release: (() => void) | undefined;
    const bothRequestsReady = new Promise<void>((resolve) => {
      release = resolve;
    });
    app.use("/api/auth/kakao/authorize", async (_req, _res, next) => {
      arrivals += 1;
      if (arrivals === 2) release?.();
      await bothRequestsReady;
      next();
    });
  }
  const server = await registerRoutes(app, {
    readDirectoryOffices: async () => ({ currentTerm: null, roles: new Set(), members: new Map() }),
    saveKakaoApplicationSession: (_generation, save) => save(),
    ...dependencies,
    kakaoOAuthStateStore,
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

export async function beginKakaoAuthorization(baseUrl: string) {
  const response = await fetch(`${baseUrl}/api/auth/kakao/start`, { redirect: "manual" });
  assert.equal(response.status, 302);
  const cookie = response.headers.get("set-cookie");
  assert.ok(cookie, "OAuth state session cookie is required");
  const location = new URL(response.headers.get("location") ?? "");
  const state = location.searchParams.get("state");
  assert.ok(state, "OAuth state query parameter is required");
  return { cookie, location, state };
}

export async function exchangeKakaoAuthorization(
  baseUrl: string,
  body: Record<string, unknown> = { code: "test-code" },
  authorization?: { cookie: string; state: string },
) {
  const started = authorization ?? (await beginKakaoAuthorization(baseUrl));
  return fetch(`${baseUrl}/api/auth/kakao/authorize`, {
    method: "POST",
    headers: {
      cookie: started.cookie,
      "content-type": "application/json",
    },
    body: JSON.stringify({ ...body, state: started.state }),
  });
}

export async function submitKakaoApplication(baseUrl: string, response: Response) {
  if (response.status !== 202 || !(await response.clone().json()).requiresApplication)
    return response;
  const cookie = response.headers.get("set-cookie");
  assert.ok(cookie);
  const info = await fetch(`${baseUrl}/api/auth/kakao/application`, { headers: { cookie } });
  assert.equal(info.status, 200);
  const { needsDetails } = await info.json();
  return fetch(`${baseUrl}/api/auth/kakao/application`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(needsDetails ? { details: registrationDetails } : {}),
  });
}

export async function postKakaoAuthorize(
  baseUrl: string,
  body?: Record<string, unknown>,
  authorization?: { cookie: string; state: string },
) {
  const response = await exchangeKakaoAuthorization(baseUrl, body, authorization);
  return submitKakaoApplication(baseUrl, response);
}

export async function createAdminSession(baseUrl: string): Promise<string> {
  const response = await fetch(`${baseUrl}/__test/admin-session`, { method: "POST" });
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie");
  assert.ok(cookie);
  return cookie;
}
