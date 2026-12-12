import assert from "node:assert/strict";
import test from "node:test";
import { updateProfileSchema, type User } from "@shared/schema";
import { toClientUser } from "./client-user";

test("toClientUser keeps a missing creation time as JSON null", () => {
  const user: User = {
    id: "00000000-0000-4000-8000-000000000008",
    kakaoId: null,
    email: "legacy@example.com",
    name: "레거시 회원",
    graduationYear: null,
    department: null,
    generation: null,
    admissionDate: null,
    graduationDate: null,
    alumniPosition: null,
    regionalAssociationPosition: null,
    isVerified: false,
    isAdmin: false,
    kakaoSyncEnabled: false,
    profileImage: null,
    phoneNumber: null,
    birthday: null,
    birthdayType: null,
    isLeapMonth: null,
    memberDetailsConfirmedAt: null,
    memberDetailsVersion: null,
    activityRegion: null,
    affiliation: null,
    joinedAt: null,
    createdAt: null,
    updatedAt: null,
  };

  const profile = toClientUser(user, false, {
    currentTerm: null,
    roles: new Set(),
    members: new Map(),
  });
  assert.equal(profile.createdAt, null);
  assert.equal(profile.academicLabel, null);
  assert.deepEqual(profile.directoryDetails, {
    academicLabel: "",
    position: null,
    regionalAssociationPosition: null,
  });
});

test("profile updates strip every protected user field", () => {
  assert.deepEqual(
    updateProfileSchema.parse({
      id: 99,
      kakaoId: "attacker-kakao-id",
      email: "attacker@example.com",
      name: "공격자",
      graduationYear: 1999,
      generation: "20",
      admissionDate: "1999-03-01",
      academicLabel: "졸업20기(99학번)",
      isVerified: false,
      isAdmin: true,
      kakaoSyncEnabled: true,
      profileImage: "https://attacker.example.com/profile.jpg",
      phoneNumber: "010-0000-0000",
      birthday: "0101",
      birthdayType: "SOLAR",
      isLeapMonth: false,
      activityRegion: "서울특별시",
      affiliation: "한의원",
      joinedAt: null,
      createdAt: new Date("2024-01-01T00:00:00.000Z"),
      updatedAt: new Date("2024-01-02T00:00:00.000Z"),
    }),
    { affiliation: "한의원" },
  );
});

test("profile updates cannot set a branch directly", () => {
  assert.equal(updateProfileSchema.safeParse({ activityRegion: "서울" }).success, false);
});
