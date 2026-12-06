import assert from "node:assert/strict";
import test from "node:test";
import { readAgreedKakaoTerms } from "./kakao-client";
import { buildKakaoAuthorizeUrl, type KakaoOAuthConfig } from "./kakao-oauth-config";
import { regionFromResidenceAddress } from "@shared/domain/residence-address";
import {
  currentRegistrationTerms,
  memberDetailsVersionFor,
  memberRegistrationUpdateSchema,
  needsMemberConfirmation,
  registrationDetailsSchema,
  registrationTermTags,
} from "@shared/contracts/member-registration";

const tags = { bylaws: "bylaws_v1", privacy: "privacy_v1" };
const id = "987654321";
const termRows = Object.values(tags).map((tag) => ({
  tag,
  agreed: true,
  required: true,
  agreed_at: "2026-07-12T00:00:00Z",
}));
const response =
  (body: unknown): typeof fetch =>
  async () =>
    Response.json(body);
const base = "경기 성남시 분당구 판교역로 231";
const details = { birthDate: "1999-03-01", residenceAddress: base };

test("the applicant's two required terms must each have one dated agreement", async () => {
  const proof = await readAgreedKakaoTerms(
    "token",
    id,
    tags,
    response({ id, service_terms: termRows }),
  );
  assert.deepEqual(proof?.privacy, {
    tag: tags.privacy,
    agreed: true,
    agreedAt: termRows[1].agreed_at,
  });
  for (const rows of [
    termRows.slice(0, 1),
    termRows.slice(1),
    [...termRows, termRows[1]],
    ...[{ agreed: false }, { agreed_at: null }, { required: false }, { tag: "prior_terms" }].map(
      (change) => [termRows[0], { ...termRows[1], ...change }],
    ),
  ]) {
    assert.equal(
      await readAgreedKakaoTerms("token", id, tags, response({ id, service_terms: rows })),
      undefined,
    );
  }
  assert.equal(
    await readAgreedKakaoTerms(
      "token",
      "123456789",
      tags,
      response({ id, service_terms: termRows }),
    ),
    undefined,
  );
});

test("removing a term preserves a member's existing confirmation of the two current documents", () => {
  const setting = [tags.bylaws, tags.privacy].join(",");
  assert.deepEqual(registrationTermTags(setting), tags);
  assert.deepEqual(registrationTermTags(setting + ",roster_v1"), tags);
  const agreedAt = termRows[0].agreed_at;
  const proof = {
    bylaws: { tag: tags.bylaws, agreed: true, agreedAt },
    privacy: { tag: tags.privacy, agreed: true, agreedAt },
  } as const;
  const previousProof = { ...proof, seoulRoster: { tag: "roster_v1", agreed: false } };
  assert.deepEqual(currentRegistrationTerms(previousProof, tags), proof);
  const member = {
    memberDetailsConfirmedAt: new Date(agreedAt),
    memberDetailsVersion: memberDetailsVersionFor(proof) + "|roster_v1",
  };
  assert.equal(needsMemberConfirmation(member, proof, tags), false);
  assert.equal(needsMemberConfirmation(member, proof, { ...tags, privacy: "prior_terms" }), true);
});

test("ordinary Kakao consent uses the two configured terms and no shipping scope", () => {
  const config: KakaoOAuthConfig = {
    environment: "development",
    restApiKey: "route-rest-key",
    clientSecret: "route-client-secret",
    redirectUri: "https://dev.example/kakao-callback",
    birthDateScopeEnabled: true,
    registrationTerms: tags,
  };
  const url = new URL(buildKakaoAuthorizeUrl(config, "state"));
  assert.equal(url.searchParams.has("scope"), false);
  assert.equal(url.searchParams.get("service_terms"), Object.values(tags).join(","));
});

test("saved address alone determines the branch, including former province names and foreign addresses", () => {
  for (const [address, expected] of [
    [base, "경기도"],
    ["대한민국 부산 해운대구 센텀로 1", "부산광역시"],
    ["전라북도 전주시 완산구", "전북특별자치도"],
    ["경기도 광주시 중앙로 1", "경기도"],
    ["미국 New York 10001", "해외"],
    ["United Kingdom London SW1", "해외"],
    ["United Kingdom", null],
    ["경기", null],
    ["광주시 중앙로 1", null],
  ] as const) {
    assert.equal(regionFromResidenceAddress(address), expected);
    assert.equal(
      registrationDetailsSchema.safeParse({ ...details, residenceAddress: address }).success,
      Boolean(expected),
    );
  }
  assert.equal(
    memberRegistrationUpdateSchema.safeParse({ details, activityRegion: "서울특별시" }).success,
    false,
  );
});
