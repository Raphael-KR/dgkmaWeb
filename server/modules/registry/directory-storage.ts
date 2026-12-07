import { alumniNameAliases, users, type User } from "@shared/schema";
import { eq, and, like, or, asc, count, sql } from "drizzle-orm";
import { db, pool } from "../../db";
import { directoryAcademicDetails } from "../../lib/member-labels";
import type { DirectoryFilter, DirectoryResult } from "@shared/contracts/directory";
import {
  currentOfficeLabels,
  directoryOfficeHistory,
  directoryPosition,
} from "./directory-offices";
import { readCurrentOfficeLabels } from "./current-office-storage";
import { readOfficerIdentityBindings } from "./officer-identity-config";
import { readAnnualMembership } from "../dues/annual-membership";
import { inRoster, rosterName } from "./roster";

export class DirectoryStorage {
  async getDirectoryAlumni(viewer: User, q?: string, management = false): Promise<DirectoryResult> {
    const managed = management && viewer.isAdmin === true;
    const [self] = await db
      .select({ generation: users.generation })
      .from(users)
      .where(eq(users.id, viewer.id));
    const generation = self?.generation || null;
    const region = viewer.activityRegion || null;
    const scope = { generation, region };
    if (!viewer.isAdmin && !generation && !region)
      return { alumni: [], total: 0, hasScope: false, scope };

    const isMember = sql<boolean>`${users.isVerified} is true`;
    const visible = viewer.isAdmin
      ? inRoster
      : and(
          inRoster,
          isMember,
          or(
            generation ? eq(users.generation, generation) : undefined,
            region ? eq(users.activityRegion, region) : undefined,
          ),
        );
    const term = managed ? undefined : q?.trim();
    const [{ total }] = await db.select({ total: count() }).from(users).where(visible);
    const listing = db
      .select({
        id: users.id,
        name: rosterName,
        profileImage: users.profileImage,
        generation: users.generation,
        department: users.department,
        admissionDate: users.admissionDate,
        graduationDate: users.graduationDate,
        position: users.alumniPosition,
        regionalAssociationPosition: users.regionalAssociationPosition,
        status: users.alumniStatus,
        isMatched: isMember,
      })
      .from(users)
      .where(
        and(
          visible,
          term
            ? or(like(users.alumniName, `%${term}%`), like(users.generation, `%${term}%`))
            : undefined,
        ),
      )
      .orderBy(asc(users.generation), asc(users.alumniName), asc(users.id));
    const rows = await (managed ? listing : listing.limit(5000));

    const memberIds = rows.filter((row) => managed || row.isMatched).map((row) => row.id);
    const [memberships, aliases] = await Promise.all([
      memberIds.length ? readAnnualMembership(pool, memberIds) : [],
      managed
        ? db
            .select({ userId: alumniNameAliases.userId, name: alumniNameAliases.name })
            .from(alumniNameAliases)
        : undefined,
    ]);
    const offices = aliases
      ? directoryOfficeHistory(
          rows,
          aliases,
          new Map(memberships.map((member) => [member.id, member.activeRoles])),
        )
      : undefined;
    const current = aliases
      ? currentOfficeLabels(rows, aliases, await readOfficerIdentityBindings())
      : await readCurrentOfficeLabels();
    const rightsMemberIds = new Set(
      memberships.filter(({ status }) => status.eligible === true).map(({ id }) => id),
    );

    return {
      total,
      scope,
      hasScope: true,
      alumni: rows.map((row) => {
        const isRightsMember = rightsMemberIds.has(row.id);
        const filters: DirectoryFilter[] = [];
        if (managed) {
          filters.push(row.status === "사망" ? "사망" : row.isMatched ? "회원" : "미가입");
          if (isRightsMember) filters.push("권리회원");
          if (row.department?.trim() === "대학원") filters.push("대학원");
          const office = offices?.get(row.id);
          if (office?.honorary) filters.push("명예회장");
          if (current.has(row.id)) filters.push("현직임원");
          else if (office?.former) filters.push("전직임원");
        }
        return {
          name: row.name,
          profileImage: row.isMatched ? row.profileImage : null,
          generation: row.generation ?? "",
          department: row.department ?? "",
          ...directoryAcademicDetails(row),
          position: directoryPosition(row.id, row.position, current),
          regionalAssociationPosition: row.regionalAssociationPosition,
          isMatched: row.isMatched,
          isRightsMember,
          ...(managed && { management: { id: row.id, filters } }),
        };
      }),
    };
  }
}
