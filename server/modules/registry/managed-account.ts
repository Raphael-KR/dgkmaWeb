import { accountCorrectionSchema, type ManagedAccount } from "@shared/contracts/account-management";
import { regionFromResidenceAddress } from "@shared/domain/residence-address";
import { users } from "@shared/schema";
import { and, eq, inArray } from "drizzle-orm";
import type { z } from "zod";
import { db } from "../../db";
import { profileAcademicLabel } from "../../lib/member-labels";
import { storage } from "../../storage";
import { identifyAccountEditor } from "../identity/account-change-history";
import { inRoster } from "./roster";
import { readDirectoryOffices } from "./current-office-storage";
import { directoryPosition } from "./directory-offices";

export async function getManagedAccount(id: string): Promise<ManagedAccount | undefined> {
  const [row] = await db
    .select({
      name: users.name,
      alumniName: users.alumniName,
      generation: users.generation,
      admission: users.admissionDate,
      status: users.alumniStatus,
      verified: users.isVerified,
      email: users.email,
      phoneNumber: users.phoneNumber,
      rosterPhone: users.alumniMobile,
      profileImage: users.profileImage,
      activityRegion: users.activityRegion,
      affiliation: users.affiliation,
      position: users.alumniPosition,
      regionalAssociationPosition: users.regionalAssociationPosition,
      joinedAt: users.joinedAt,
      birthDate: users.birthDate,
      residenceAddress: users.residenceAddress,
    })
    .from(users)
    .where(and(inRoster, eq(users.id, id)));
  if (!row) return;
  const [membership, payments, current] = await Promise.all([
    storage.getMembershipStatus(id),
    storage.getMemberPaymentHistory(id),
    readDirectoryOffices([id]),
  ]);
  return {
    membership,
    payments,
    positions: {
      position: directoryPosition(id, row.position, current),
      regionalAssociationPosition: row.regionalAssociationPosition,
    },
    status: row.status,
    hasAccount: row.verified === true,
    birthDate: row.birthDate,
    residenceAddress: row.residenceAddress,
    account: {
      name: row.verified ? row.name : row.alumniName!,
      academicLabel: profileAcademicLabel(row.generation, row.admission),
      profileImage: row.profileImage,
      activityRegion: row.activityRegion,
      affiliation: row.affiliation,
      email: row.email ?? "",
      phoneNumber: row.phoneNumber ?? (row.status === "사망" ? null : row.rosterPhone),
      joinedAt: row.joinedAt?.toISOString() ?? null,
    },
  };
}

export async function correctManagedAccount(
  id: string,
  actorId: string,
  change: z.infer<typeof accountCorrectionSchema>,
) {
  return db.transaction(async (tx) => {
    const locked = await tx
      .select({
        id: users.id,
        admin: users.isAdmin,
        inRoster,
        verified: users.isVerified,
        confirmed: users.memberDetailsConfirmedAt,
        birthDate: users.birthDate,
        residenceAddress: users.residenceAddress,
        affiliation: users.affiliation,
      })
      .from(users)
      .where(inArray(users.id, [id, actorId]))
      .orderBy(users.id)
      .for("update");
    const editor = locked.find((row) => row.id === actorId);
    if (!editor?.admin || !editor.verified) return "forbidden";
    const row = locked.find((row) => row.id === id && row.inRoster);
    if (!row) return "missing";
    if (!row.verified) return "no_account";
    if ((change.birthDate || change.residenceAddress) && !row.confirmed) return "unconfirmed";
    if (
      (change.birthDate && row.birthDate !== change.birthDate.from) ||
      (change.residenceAddress && row.residenceAddress !== change.residenceAddress.from) ||
      (change.affiliation && row.affiliation !== change.affiliation.from)
    )
      return "stale";
    await identifyAccountEditor(tx, { kind: "admin", id: actorId, source: "admin" }, change.reason);
    await tx
      .update(users)
      .set({
        ...(change.birthDate && { birthDate: change.birthDate.to }),
        ...(change.residenceAddress && {
          residenceAddress: change.residenceAddress.to,
          activityRegion: regionFromResidenceAddress(change.residenceAddress.to),
        }),
        ...(change.affiliation && { affiliation: change.affiliation.to }),
        updatedAt: new Date(),
      })
      .where(eq(users.id, id));
    return "saved";
  });
}
