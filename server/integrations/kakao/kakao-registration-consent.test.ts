import assert from "node:assert/strict";
import test from "node:test";
import { readAgreedKakaoTerms, readDefaultKakaoAddress } from "./kakao-client";
import { buildKakaoAuthorizeUrl, type KakaoOAuthConfig } from "./kakao-oauth-config";
import { regionFromResidenceAddress } from "@shared/domain/residence-address";
import {
  memberRegistrationUpdateSchema,
  registrationDetailsSchema,
} from "@shared/contracts/member-registration";

const tags = { bylaws: "bylaws_v1", privacy: "privacy_v1", seoulRoster: "roster_v1" };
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

test("only the three required, dated, agreed tags for the authenticated applicant count", async () => {
  const proof = await readAgreedKakaoTerms(
    "token",
    id,
    tags,
    response({ id, service_terms: termRows }),
  );
  assert.deepEqual(proof?.seoulRoster, {
    tag: tags.seoulRoster,
    agreed: true,
    agreedAt: termRows[2].agreed_at,
  });
  for (const rows of [
    termRows.slice(0, 2),
    [...termRows, termRows[2]],
    ...[{ agreed: false }, { agreed_at: null }, { required: false }, { tag: "prior_terms" }].map(
      (change) => [...termRows.slice(0, 2), { ...termRows[2], ...change }],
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

test("shipping suggestion includes only the default base and detail address", async () => {
  const shipping_address = {
    is_default: true,
    base_address: base,
    detail_address: "6층",
    receiver_name: "판교",
    receiver_phone_number1: "031-123-2345",
  };
  const result = await readDefaultKakaoAddress("token", id, async (url, init) => {
    assert.equal(String(url), "https://kapi.kakao.com/v2/user/shipping_address");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer token");
    return Response.json({
      user_id: id,
      shipping_address_needs_agreement: false,
      shipping_address,
    });
  });
  assert.equal(result, base + " 6층");
  for (const body of [
    { user_id: id },
    { user_id: id, shipping_address_needs_agreement: true, shipping_address },
    { user_id: "123456789", shipping_address },
    { user_id: id, shipping_address: { ...shipping_address, is_default: false } },
  ]) {
    assert.equal(await readDefaultKakaoAddress("token", id, response(body)), undefined);
  }
  assert.equal(
    await readDefaultKakaoAddress("token", id, async () => new Response(null, { status: 403 })),
    undefined,
  );
  assert.equal(
    await readDefaultKakaoAddress("token", id, async () => {
      throw new Error("offline");
    }),
    undefined,
  );
});

test("optional shipping uses ordinary Kakao consent and the three configured terms", () => {
  const config: KakaoOAuthConfig = {
    environment: "development",
    restApiKey: "route-rest-key",
    clientSecret: "route-client-secret",
    redirectUri: "https://dev.example/kakao-callback",
    shippingAddressEnabled: true,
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
