import type { ClientUser, User } from "@shared/schema";
import { directoryAcademicDetails, profileAcademicLabel } from "../../lib/member-labels";
import { directoryPosition, type CurrentOfficeLabels } from "../registry/directory-offices";

export function toClientUser(
  user: User,
  needsMemberDetails: boolean,
  offices: CurrentOfficeLabels,
): ClientUser {
  return {
    email: user.email ?? "",
    name: user.name,
    graduationYear: user.graduationYear,
    academicLabel: profileAcademicLabel(user.generation, user.admissionDate),
    directoryDetails: {
      academicLabel: directoryAcademicDetails(user).academicLabel,
      position: directoryPosition(user.id, user.alumniPosition, offices),
      regionalAssociationPosition: user.regionalAssociationPosition,
    },
    isVerified: user.isVerified,
    isAdmin: user.isAdmin,
    profileImage: user.profileImage,
    phoneNumber: user.phoneNumber,
    birthday: user.birthday,
    birthdayType: user.birthdayType,
    isLeapMonth: user.isLeapMonth,
    activityRegion: user.activityRegion,
    needsMemberDetails,
    affiliation: user.affiliation,
    joinedAt: user.joinedAt?.toISOString() ?? null,
    createdAt: user.createdAt?.toISOString() ?? null,
  };
}
