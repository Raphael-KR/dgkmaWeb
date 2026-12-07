import { users } from "@shared/schema";
import { rosterName } from "./roster";
import { directoryPosition, type CurrentOfficeLabels } from "./directory-offices";

export const adminAlumniColumns = {
  id: users.id,
  name: rosterName,
  department: users.department,
  generation: users.generation,
  admissionDate: users.admissionDate,
  graduationDate: users.graduationDate,
  mobile: users.alumniMobile,
  group: users.alumniGroup,
  status: users.alumniStatus,
  alumniPosition: users.alumniPosition,
  regionalAssociationPosition: users.regionalAssociationPosition,
  memo: users.alumniMemo,
};

export function withDirectoryPosition<T extends { id: string; alumniPosition: string | null }>(
  row: T,
  current: CurrentOfficeLabels,
) {
  return { ...row, alumniPosition: directoryPosition(row.id, row.alumniPosition, current) };
}
