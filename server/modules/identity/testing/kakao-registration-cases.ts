import assert from "node:assert/strict";
import test from "node:test";
import { PendingRegistrationConflictError } from "../../../storage";
import type { PendingRegistrationReviewInput } from "../../../storage";
import { confirmedMemberDetails } from "../member-registration-storage";
import {
  APPLICATION_VERSION,
  memberDetailsVersionFor,
  REGISTRATION_CONSENT_VERSION,
} from "@shared/contracts/member-registration";
import {
  newKakaoUserInfo,
  registrationDetails,
  termProof,
  startServer,
  config,
  kakaoResponses,
  kakaoAuthStorageDouble,
  postKakaoAuthorize,
  createdUser,
  beginKakaoAuthorization,
  exchangeKakaoAuthorization,
  submitKakaoApplication,
  finalizeKakaoLoginDouble,
  alumniRecord,
} from "./kakao-oauth-fixtures";

export function registerKakaoRegistrationCases() {
  test("Kakao identity does not record an application until the applicant submits it", async () => {
    const submissions: unknown[] = [];
    const server = await startServer({
      getKakaoOAuthConfig: () => config,
      kakaoFetch: kakaoResponses(),
      kakaoAuthStorage: kakaoAuthStorageDouble({
        findAlumniByName: async () => [alumniRecord],
        createUserWithAlumniClaim: async (_user, _name, _phone, _startedAt, application) => {
          submissions.push(application);
          return createdUser;
        },
      }),
    });
    try {
      const identity = await exchangeKakaoAuthorization(server.baseUrl);
      assert.equal(identity.status, 202);
      assert.equal((await identity.clone().json()).requiresApplication, true);
      assert.deepEqual(submissions, []);

      const cookie = identity.headers.get("set-cookie");
      assert.ok(cookie);
      const missingConsent = await fetch(`${server.baseUrl}/api/auth/kakao/application`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ applicationVersion: APPLICATION_VERSION }),
      });
      assert.equal(missingConsent.status, 400);
      assert.deepEqual(submissions, []);

      const denied = await fetch(`${server.baseUrl}/api/users/registration-details`);
      assert.equal(denied.status, 401);
      assert.equal(denied.headers.get("cache-control"), "no-store");

      const member = await submitKakaoApplication(server.baseUrl, identity);
      assert.equal(member.status, 200);
      assert.deepEqual(submissions, [
        {
          applicationVersion: APPLICATION_VERSION,
          consentVersion: REGISTRATION_CONSENT_VERSION,
          serviceTerms: termProof,
          details: registrationDetails,
        },
      ]);
    } finally {
      await server.close();
    }
  });

  test("an applicant can edit a suggested shipping address before the one application is submitted", async () => {
    const updatedAddress = "부산 해운대구 센텀로 1";
    const userInfo = {
      ...newKakaoUserInfo,
      kakao_account: {
        ...newKakaoUserInfo.kakao_account,
        birthyear: "1999",
        birthday: "0301",
        birthday_type: "SOLAR",
      },
    };
    const responses = kakaoResponses(userInfo);
    const branches: string[] = [];
    const member = {
      ...createdUser,
      memberDetailsConfirmedAt: new Date(),
      memberDetailsVersion: memberDetailsVersionFor(termProof),
      activityRegion: "부산광역시",
    };
    const server = await startServer({
      getKakaoOAuthConfig: () => ({
        ...config,
        shippingAddressEnabled: true,
        birthDateScopeEnabled: true,
      }),
      kakaoFetch: async (url) => {
        if (!String(url).endsWith("/shipping_address")) return responses();
        return Response.json({
          user_id: newKakaoUserInfo.id,
          shipping_address: {
            is_default: true,
            base_address: registrationDetails.residenceAddress,
            receiver_name: "판교",
          },
        });
      },
      kakaoAuthStorage: kakaoAuthStorageDouble({
        findAlumniByName: async () => [alumniRecord],
        createUserWithAlumniClaim: async (_user, _name, _phone, _startedAt, application) => {
          assert.ok(application?.details);
          assert.equal(application.details.residenceAddress, updatedAddress);
          branches.push(
            confirmedMemberDetails(application.details, application.serviceTerms).activityRegion,
          );
          return member;
        },
        finalizeKakaoLogin: finalizeKakaoLoginDouble(member),
      }),
    });
    try {
      const identity = await exchangeKakaoAuthorization(server.baseUrl);
      assert.equal(identity.status, 202);
      assert.deepEqual((await identity.json()).suggestion, {
        suggestedBirthDate: registrationDetails.birthDate,
        suggestedAddress: registrationDetails.residenceAddress,
      });
      assert.deepEqual(branches, []);
      const cookie = identity.headers.get("set-cookie");
      assert.ok(cookie);
      const applicationUrl = server.baseUrl + "/api/auth/kakao/application";
      const savedSession = await fetch(applicationUrl, { headers: { cookie } });
      assert.deepEqual(await savedSession.json(), {
        name: newKakaoUserInfo.kakao_account.name,
        phoneNumber: newKakaoUserInfo.kakao_account.phone_number,
        needsDetails: true,
      });
      const submitted = await fetch(applicationUrl, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          details: { ...registrationDetails, residenceAddress: updatedAddress },
        }),
      });
      assert.equal(submitted.status, 200);
      const result = await submitted.json();
      assert.equal(result.user.activityRegion, "부산광역시");
      assert.equal(result.requiresMemberDetails, false);
      assert.doesNotMatch(JSON.stringify(result), /센텀로|판교|1999-03-01|receiver_name/);
      assert.deepEqual(branches, ["부산광역시"]);
    } finally {
      await server.close();
    }
  });

  test("logging in again after address confirmation does not read shipping or change the branch", async () => {
    const member = {
      ...createdUser,
      memberDetailsConfirmedAt: new Date(),
      memberDetailsVersion: memberDetailsVersionFor(termProof),
      activityRegion: "부산광역시",
    };
    const responses = kakaoResponses();
    let shippingRequests = 0;
    const server = await startServer({
      getKakaoOAuthConfig: () => ({ ...config, shippingAddressEnabled: true }),
      kakaoFetch: async (url) => {
        if (String(url).endsWith("/shipping_address")) shippingRequests++;
        return responses();
      },
      kakaoAuthStorage: kakaoAuthStorageDouble({
        getUserByKakaoId: async () => member,
        finalizeKakaoLogin: finalizeKakaoLoginDouble(member),
      }),
    });
    try {
      const response = await exchangeKakaoAuthorization(server.baseUrl);
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.requiresMemberDetails, false);
      assert.equal(result.user.activityRegion, member.activityRegion);
      assert.equal(result.suggestion, undefined);
      assert.equal(shippingRequests, 0);
    } finally {
      await server.close();
    }
  });

  test("unverified Kakao email is rejected before member lookup or pending creation", async () => {
    let storageCalls = 0;
    const userInfo = {
      ...newKakaoUserInfo,
      kakao_account: {
        ...newKakaoUserInfo.kakao_account,
        is_email_verified: false,
      },
    };
    const server = await startServer({
      getKakaoOAuthConfig: () => config,
      kakaoFetch: kakaoResponses(userInfo),
      kakaoAuthStorage: kakaoAuthStorageDouble({
        getUserByKakaoId: async () => {
          storageCalls += 1;
          return undefined;
        },
        createOrRefreshPendingRegistration: async () => {
          storageCalls += 1;
          throw new Error("unverified email must not create pending registration");
        },
      }),
    });
    try {
      const response = await postKakaoAuthorize(server.baseUrl);
      assert.equal(response.status, 400);
      assert.equal(storageCalls, 0);
    } finally {
      await server.close();
    }
  });

  test("same email with a different or missing Kakao ID never auto-links and creates pending review", async () => {
    let loginFinalized = false;
    let createUserCalled = false;
    let pendingUserData: Record<string, unknown> | undefined;
    const emailUser = { ...createdUser, id: "00000000-0000-4000-8000-000000000017", kakaoId: null };
    const server = await startServer({
      getKakaoOAuthConfig: () => config,
      kakaoFetch: kakaoResponses(),
      kakaoAuthStorage: kakaoAuthStorageDouble({
        getUserByEmail: async () => emailUser,
        finalizeKakaoLogin: async () => {
          loginFinalized = true;
          return emailUser;
        },
        createUserWithAlumniClaim: async () => {
          createUserCalled = true;
          return createdUser;
        },
        createOrRefreshPendingRegistration: async (
          registration: PendingRegistrationReviewInput,
        ) => {
          pendingUserData = registration.userData;
          return {
            kind: "pending" as const,
            registration: { id: 1, ...registration, status: "pending", createdAt: new Date() },
          };
        },
      }),
    });
    try {
      const response = await postKakaoAuthorize(server.baseUrl);
      assert.equal(response.status, 202);
      assert.equal(loginFinalized, false);
      assert.equal(createUserCalled, false);
      assert.equal(pendingUserData?.conflictReason, "email_conflict");
      assert.equal((await response.json()).requiresApproval, true);
    } finally {
      await server.close();
    }
  });

  test("pending refresh that finds an approved Kakao member logs that member in", async () => {
    const approvedUser = {
      ...createdUser,
      id: "00000000-0000-4000-8000-000000000073",
      activityRegion: "서울특별시",
      profileImage: "https://cdn.example.com/stale-profile.jpg",
      birthday: "0101",
      birthdayType: "SOLAR",
      isLeapMonth: false,
    };
    const server = await startServer({
      getKakaoOAuthConfig: () => config,
      kakaoFetch: kakaoResponses(),
      kakaoAuthStorage: kakaoAuthStorageDouble({
        getUser: async (id: string) => (id === approvedUser.id ? approvedUser : undefined),
        createOrRefreshPendingRegistration: async () => ({
          kind: "registered" as const,
          user: approvedUser,
        }),
        finalizeKakaoLogin: finalizeKakaoLoginDouble(approvedUser),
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
      assert.ok(
        authenticatedCookie,
        "approved member login must issue an authenticated session cookie",
      );
      const responseBody = await response.json();
      assert.equal("id" in responseBody.user, false);
      assert.equal(responseBody.user.profileImage, approvedUser.profileImage);
      assert.equal(responseBody.user.birthday, approvedUser.birthday);

      const meResponse = await fetch(`${server.baseUrl}/api/auth/me`, {
        headers: { cookie: authenticatedCookie },
      });
      assert.equal(meResponse.status, 200);
      assert.deepEqual((await meResponse.json()).user, responseBody.user);
    } finally {
      await server.close();
    }
  });

  test("transactional email race creates an email_conflict review instead of returning 500", async () => {
    let pendingReason: string | undefined;
    const emailConflict = Object.assign(new PendingRegistrationConflictError(), {
      conflictReason: "email_conflict" as const,
    });
    const server = await startServer({
      getKakaoOAuthConfig: () => config,
      kakaoFetch: kakaoResponses(),
      kakaoAuthStorage: kakaoAuthStorageDouble({
        findAlumniByName: async () => [alumniRecord],
        createUserWithAlumniClaim: async () => {
          throw emailConflict;
        },
        createOrRefreshPendingRegistration: async (
          registration: PendingRegistrationReviewInput,
        ) => {
          pendingReason = registration.userData.conflictReason;
          return {
            kind: "pending" as const,
            registration: { id: 1, ...registration, status: "pending", createdAt: new Date() },
          };
        },
      }),
    });
    try {
      const response = await postKakaoAuthorize(server.baseUrl);
      assert.equal(response.status, 202);
      assert.equal(pendingReason, "email_conflict");
      assert.equal((await response.json()).requiresApproval, true);
    } finally {
      await server.close();
    }
  });

  test("missing alumni match creates or refreshes pending review with not_found", async () => {
    let pendingUserData: Record<string, unknown> | undefined;
    let pendingRegistrationCalls = 0;
    let memberWriteCalls = 0;
    const server = await startServer({
      getKakaoOAuthConfig: () => config,
      kakaoFetch: kakaoResponses(),
      kakaoAuthStorage: kakaoAuthStorageDouble({
        createUserWithAlumniClaim: async () => {
          memberWriteCalls += 1;
          return createdUser;
        },
        finalizeKakaoLogin: async () => {
          memberWriteCalls += 1;
          return createdUser;
        },
        createOrRefreshPendingRegistration: async (
          registration: PendingRegistrationReviewInput,
        ) => {
          pendingRegistrationCalls += 1;
          pendingUserData = registration.userData;
          return {
            kind: "pending" as const,
            registration: { id: 1, ...registration, status: "pending", createdAt: new Date() },
          };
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
      assert.equal(response.status, 202);
      assert.equal(pendingRegistrationCalls, 1);
      assert.equal(memberWriteCalls, 0);
      assert.equal(pendingUserData?.conflictReason, "not_found");
      assert.deepEqual(pendingUserData?.serviceTerms, termProof);
      assert.doesNotMatch(
        JSON.stringify(pendingUserData),
        /birthDate|residenceAddress|suggestedAddress/,
      );
      const meResponse = await fetch(`${server.baseUrl}/api/auth/me`, {
        headers: { cookie: authorization.cookie },
      });
      assert.equal(meResponse.status, 401);
      assert.deepEqual(await meResponse.json(), { message: "Not authenticated" });
    } finally {
      await server.close();
    }
  });
}
