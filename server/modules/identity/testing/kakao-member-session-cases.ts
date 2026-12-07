import assert from "node:assert/strict";
import test from "node:test";
import {
  OWN_BIRTH_DATE_ENDPOINT,
  REGISTRATION_CONSENT_VERSION,
} from "@shared/contracts/member-registration";
import { storage } from "../../../storage";
import { confirmedMemberDetails } from "../member-registration-storage";
import {
  PendingRegistrationConflictError,
  PhoneRegistrationConflictError,
} from "../registration-support";
import type { User } from "@shared/schema";
import {
  startServer,
  config,
  finalizeKakaoLoginDouble,
  beginKakaoAuthorization,
  postKakaoAuthorize,
  createdUser,
  kakaoResponses,
  kakaoAuthStorageDouble,
  newKakaoUserInfo,
  exchangeKakaoAuthorization,
  registrationDetails,
  termProof,
  termTags,
} from "./kakao-oauth-fixtures";

export function registerKakaoMemberSessionCases() {
  test("a returning member confirms current terms and details once, including after an interrupted login", async (t) => {
    const joinedAt = createdUser.createdAt!;
    let member: User = {
      ...createdUser,
      joinedAt,
      activityRegion: "경기도",
      memberDetailsConfirmedAt: joinedAt,
      memberDetailsVersion: REGISTRATION_CONSENT_VERSION,
    };
    let storedDetails = registrationDetails;
    let tags = termTags;
    let responses = kakaoResponses();
    let confirmationCount = 0;
    const payments = t.mock.method(storage, "getMemberPaymentHistory", async (id: string) => {
      assert.equal(id, member.id);
      return [];
    });
    const server = await startServer(
      {
        getKakaoOAuthConfig: () => ({ ...config, registrationTerms: tags }),
        kakaoFetch: () => responses(),
        kakaoAuthStorage: kakaoAuthStorageDouble({
          getUser: async (id) => (id === member.id ? member : undefined),
          getUserByKakaoId: async () => member,
          finalizeKakaoLogin: (id, login, save) =>
            finalizeKakaoLoginDouble(member)(id, login, save),
          createUserWithAlumniClaim: async () => {
            throw new Error("unexpected new application");
          },
          createOrRefreshPendingRegistration: async () => {
            throw new Error("unexpected new review");
          },
        }),
        memberRegistrationStorage: {
          getOwnRegistrationDetails: async (id) => {
            assert.equal(id, member.id);
            return { details: { ...storedDetails, confirmedAt: member.memberDetailsConfirmedAt! } };
          },
          saveOwnRegistrationDetails: async (id, details, terms) => {
            assert.equal(id, member.id);
            assert.deepEqual(terms, {
              ...termProof,
              privacy: { ...termProof.privacy, tag: tags.privacy },
            });
            const confirmed = confirmedMemberDetails(details, terms);
            storedDetails = details;
            member = {
              ...member,
              memberDetailsVersion: confirmed.memberDetailsVersion,
              memberDetailsConfirmedAt: new Date(),
              activityRegion: confirmed.activityRegion,
            };
            confirmationCount++;
            return { activityRegion: confirmed.activityRegion };
          },
        },
      },
      { enforceMemberConfirmation: true },
    );
    async function login(agreedTags = termTags) {
      responses = kakaoResponses(newKakaoUserInfo, agreedTags);
      return exchangeKakaoAuthorization(server.baseUrl);
    }
    const detailsUrl = server.baseUrl + "/api/users/registration-details";
    const birthDateUrl = server.baseUrl + OWN_BIRTH_DATE_ENDPOINT;
    const paymentsUrl = server.baseUrl + "/api/payments/me";
    try {
      assert.equal((await fetch(birthDateUrl)).status, 401);
      const first = await login();
      assert.equal(first.status, 200);
      assert.equal((await first.json()).requiresMemberDetails, true);
      const resumed = await login();
      const headers = {
        cookie: resumed.headers.get("set-cookie")!,
        "content-type": "application/json",
      };
      assert.ok(headers.cookie);
      assert.equal((await resumed.json()).requiresMemberDetails, true);
      const me = await fetch(server.baseUrl + "/api/auth/me", { headers });
      const profile = (await me.json()).user;
      assert.equal(profile.needsMemberDetails, true);
      assert.equal(profile.joinedAt, joinedAt.toISOString());
      assert.doesNotMatch(
        JSON.stringify(profile),
        /residenceAddress|birthDate|memberDetailsVersion/,
      );
      for (const url of [paymentsUrl, server.baseUrl + "/objects/uploads/"]) {
        const blocked = await fetch(url, { headers });
        assert.equal(blocked.status, 403);
        assert.equal((await blocked.json()).code, "MEMBER_DETAILS_REQUIRED");
      }
      assert.equal(payments.mock.callCount(), 0);
      const previous = await (await fetch(detailsUrl, { headers })).json();
      assert.equal(previous.hasCurrentTerms, true);
      assert.equal(previous.details.residenceAddress, registrationDetails.residenceAddress);
      assert.equal(confirmationCount, 0);
      const details = { ...registrationDetails, residenceAddress: "부산 해운대구 센텀로 1" };
      const update = { method: "PUT", headers, body: JSON.stringify({ details }) };
      const saved = await fetch(detailsUrl, update);
      assert.equal(saved.status, 200);
      assert.equal((await saved.json()).activityRegion, "부산광역시");
      const ownBirthDate = await fetch(birthDateUrl, { headers });
      assert.equal(ownBirthDate.status, 200);
      assert.equal(ownBirthDate.headers.get("cache-control"), "no-store");
      assert.deepEqual(await ownBirthDate.json(), { birthDate: details.birthDate });
      assert.equal((await fetch(paymentsUrl, { headers })).status, 200);
      assert.equal(payments.mock.callCount(), 1);
      const next = await login();
      assert.equal((await next.json()).requiresMemberDetails, false);
      assert.equal(member.joinedAt, joinedAt);

      // An old session and old provider evidence cannot satisfy newly required terms.
      tags = { ...termTags, privacy: "prior_terms" };
      assert.equal(
        (await (await fetch(server.baseUrl + "/api/auth/me", { headers })).json()).user
          .needsMemberDetails,
        true,
      );
      assert.equal((await fetch(paymentsUrl, { headers })).status, 403);
      assert.deepEqual(await (await fetch(detailsUrl, { headers })).json(), {
        details: null,
        termsAvailable: true,
        hasCurrentTerms: false,
      });
      assert.deepEqual(await (await fetch(birthDateUrl, { headers })).json(), { birthDate: null });
      assert.equal((await fetch(detailsUrl, update)).status, 403);
      assert.equal((await login()).status, 403);
      assert.equal(confirmationCount, 1);

      const newAgreement = await login(tags);
      assert.equal(newAgreement.status, 200);
      assert.equal((await newAgreement.json()).requiresMemberDetails, true);
      const currentCookie = newAgreement.headers.get("set-cookie");
      assert.ok(currentCookie);
      const confirmed = await fetch(detailsUrl, {
        ...update,
        headers: { ...headers, cookie: currentCookie },
      });
      assert.equal(confirmed.status, 200);
      assert.equal(confirmationCount, 2);
      assert.equal((await (await login(tags)).json()).requiresMemberDetails, false);
      assert.equal(member.joinedAt, joinedAt);
    } finally {
      await server.close();
    }
  });

  test("successful Kakao member login rotates the session before authentication", async () => {
    const requests: Array<{ input: string; init?: RequestInit }> = [];
    const userInfo = {
      id: 123456789,
      kakao_account: {
        email: "member@example.com",
        is_email_verified: true,
        name: "홍길동",
        profile: { profile_image_url: "https://cdn.example.com/profile.jpg" },
        phone_number: "+82 10-1234-5678",
        birthday: "0101",
        birthday_type: "SOLAR",
        is_leap_month: false,
      },
    };
    const responses = [
      new Response(JSON.stringify({ access_token: "test-access-token" }), {
        headers: { "content-type": "application/json" },
      }),
      new Response(JSON.stringify(userInfo), {
        headers: { "content-type": "application/json" },
      }),
    ];
    const kakaoFetch: typeof fetch = async (input, init) => {
      requests.push({ input: String(input), init });
      const response = responses.shift();
      assert.ok(response, "unexpected Kakao fetch call");
      return response;
    };
    const existingUser: User = {
      id: "00000000-0000-4000-8000-000000000007",
      kakaoId: "123456789",
      email: "old@example.com",
      name: "옛이름",
      graduationYear: 2004,
      generation: null,
      admissionDate: null,
      department: null,
      graduationDate: null,
      alumniPosition: null,
      regionalAssociationPosition: null,
      isVerified: true,
      isAdmin: false,
      kakaoSyncEnabled: true,
      profileImage: null,
      phoneNumber: "010-5555-5555",
      birthday: "1225",
      birthdayType: "LUNAR",
      isLeapMonth: true,
      memberDetailsConfirmedAt: null,
      memberDetailsVersion: null,
      activityRegion: "서울특별시",
      affiliation: null,
      joinedAt: null,
      createdAt: new Date("2024-01-01T00:00:00.000Z"),
      updatedAt: new Date("2024-01-02T00:00:00.000Z"),
    };
    let savedUpdates: Partial<User> | undefined;
    let storedUser = existingUser;
    const server = await startServer({
      getKakaoOAuthConfig: () => ({ ...config, registrationTerms: undefined }),
      kakaoFetch,
      kakaoAuthStorage: kakaoAuthStorageDouble({
        getUser: async () => storedUser,
        getUserByKakaoId: async () => existingUser,
        finalizeKakaoLogin: finalizeKakaoLoginDouble(existingUser, (updates) => {
          savedUpdates = updates;
          storedUser = { ...existingUser, ...updates };
        }),
        findAlumniByName: async () => {
          throw new Error("a returning member needs no roster match");
        },
      }),
    });
    try {
      const authorization = await beginKakaoAuthorization(server.baseUrl);
      const response = await postKakaoAuthorize(
        server.baseUrl,
        { code: "test-code" },
        authorization,
      );
      assert.equal(response.status, 200);
      const authenticatedCookie = response.headers.get("set-cookie");
      assert.ok(authenticatedCookie, "successful login must issue an authenticated session cookie");
      assert.equal(
        authenticatedCookie === authorization.cookie,
        false,
        "successful login must change the session identifier",
      );
      assert.equal(requests.length, 2);
      assert.equal(requests[1]?.input, "https://kapi.kakao.com/v2/user/me?secure_resource=true");
      assert.equal(
        new Headers(requests[1]?.init?.headers).get("Authorization"),
        "Bearer test-access-token",
      );
      assert.deepEqual(savedUpdates, {
        name: "홍길동",
        email: "member@example.com",
        phoneNumber: "+82 10-1234-5678",
        profileImage: "https://cdn.example.com/profile.jpg",
        birthday: "0101",
        birthdayType: "SOLAR",
        isLeapMonth: false,
      });
      const responseBody = await response.json();
      assert.deepEqual(responseBody.user, {
        email: "member@example.com",
        name: "홍길동",
        graduationYear: 2004,
        academicLabel: null,
        directoryDetails: { academicLabel: "", position: null, regionalAssociationPosition: null },
        isVerified: true,
        isAdmin: false,
        profileImage: "https://cdn.example.com/profile.jpg",
        phoneNumber: "+82 10-1234-5678",
        birthday: "0101",
        birthdayType: "SOLAR",
        isLeapMonth: false,
        needsMemberDetails: false,
        activityRegion: "서울특별시",
        affiliation: null,
        joinedAt: null,
        createdAt: "2024-01-01T00:00:00.000Z",
      });
      assert.doesNotMatch(JSON.stringify(responseBody), /kakaoId|updatedAt|test-access-token/);

      const oldSessionResponse = await fetch(`${server.baseUrl}/api/auth/me`, {
        headers: { cookie: authorization.cookie },
      });
      assert.equal(oldSessionResponse.status, 401);
      assert.deepEqual(await oldSessionResponse.json(), { message: "Not authenticated" });

      const authenticatedSessionResponse = await fetch(`${server.baseUrl}/api/auth/me`, {
        headers: { cookie: authenticatedCookie },
      });
      assert.equal(authenticatedSessionResponse.status, 200);
      assert.deepEqual((await authenticatedSessionResponse.json()).user, responseBody.user);
    } finally {
      await server.close();
    }
  });

  test("a configured Kakao administrator regains database admin status after login", async () => {
    const storedUser = { ...createdUser, isAdmin: false };
    let savedUpdates: Partial<User> | undefined;
    const server = await startServer({
      getKakaoOAuthConfig: () => config,
      kakaoFetch: kakaoResponses(),
      isKakaoAdministrator: (kakaoId) => kakaoId === createdUser.kakaoId,
      kakaoAuthStorage: kakaoAuthStorageDouble({
        getUser: async () => storedUser,
        getUserByKakaoId: async () => storedUser,
        finalizeKakaoLogin: finalizeKakaoLoginDouble(storedUser, (updates) => {
          savedUpdates = updates;
        }),
      }),
    });

    try {
      const response = await postKakaoAuthorize(server.baseUrl);
      assert.equal(response.status, 200);
      assert.deepEqual(savedUpdates, { isAdmin: true });
      assert.equal((await response.json()).user.isAdmin, true);
    } finally {
      await server.close();
    }
  });

  test("Kakao administrator recovery does not revoke an existing administrator", async () => {
    const storedUser = { ...createdUser, isAdmin: true };
    let savedUpdates: Partial<User> | undefined;
    const server = await startServer({
      getKakaoOAuthConfig: () => config,
      kakaoFetch: kakaoResponses(),
      isKakaoAdministrator: () => false,
      kakaoAuthStorage: kakaoAuthStorageDouble({
        getUser: async () => storedUser,
        getUserByKakaoId: async () => storedUser,
        finalizeKakaoLogin: finalizeKakaoLoginDouble(storedUser, (updates) => {
          savedUpdates = updates;
        }),
      }),
    });

    try {
      const response = await postKakaoAuthorize(server.baseUrl);
      assert.equal(response.status, 200);
      assert.equal(savedUpdates, undefined);
      assert.equal((await response.json()).user.isAdmin, true);
    } finally {
      await server.close();
    }
  });

  for (const needsAgreement of [false, true]) {
    const scenario = needsAgreement
      ? "explicit consent required clears"
      : "omitted values preserve";
    test(`${scenario} the stored Kakao photo and birthday`, async () => {
      const storedUser = {
        ...createdUser,
        profileImage: "https://cdn.example.com/profile.jpg",
        birthday: "0215",
        birthdayType: "LUNAR",
        isLeapMonth: true,
      };
      const info = {
        ...newKakaoUserInfo,
        kakao_account: {
          ...newKakaoUserInfo.kakao_account,
          ...(needsAgreement && {
            birthday_needs_agreement: true,
            profile_image_needs_agreement: true,
          }),
        },
      };
      const server = await startServer({
        getKakaoOAuthConfig: () => config,
        kakaoFetch: kakaoResponses(info),
        kakaoAuthStorage: kakaoAuthStorageDouble({
          getUserByKakaoId: async () => storedUser,
          finalizeKakaoLogin: finalizeKakaoLoginDouble(storedUser),
        }),
      });
      try {
        const response = await postKakaoAuthorize(server.baseUrl);
        assert.equal(response.status, 200);
        const { user } = await response.json();
        for (const key of ["profileImage", "birthday", "birthdayType", "isLeapMonth"] as const) {
          assert.equal(user[key], needsAgreement ? null : storedUser[key]);
        }
      } finally {
        await server.close();
      }
    });
  }

  for (const conflict of [
    new PendingRegistrationConflictError("email_conflict"),
    new PhoneRegistrationConflictError(),
  ]) {
    test(`existing member contact conflict refuses the login: ${conflict.name}`, async () => {
      const server = await startServer({
        getKakaoOAuthConfig: () => config,
        kakaoFetch: kakaoResponses(),
        kakaoAuthStorage: kakaoAuthStorageDouble({
          getUserByKakaoId: async () => createdUser,
          finalizeKakaoLogin: async () => {
            throw conflict;
          },
          createOrRefreshPendingRegistration: async () => {
            throw new Error("unexpected registration");
          },
        }),
      });
      try {
        const auth = await beginKakaoAuthorization(server.baseUrl);
        const response = await postKakaoAuthorize(server.baseUrl, { code: "test-code" }, auth);
        assert.equal(response.status, 409);
        assert.match(
          (await response.json()).message,
          conflict instanceof PhoneRegistrationConflictError ? /휴대전화/ : /이메일/,
        );
        const me = await fetch(`${server.baseUrl}/api/auth/me`, {
          headers: { cookie: auth.cookie },
        });
        assert.equal(me.status, 401);
      } finally {
        await server.close();
      }
    });
  }
}
