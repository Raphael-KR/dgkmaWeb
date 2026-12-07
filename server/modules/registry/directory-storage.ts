import { users, type User } from "@shared/schema";
import { eq, and, like, or, asc, count, sql } from "drizzle-orm";
import { db, pool } from "../../db";
import { directoryAcademicDetails } from "../../lib/member-labels";
import type { DirectoryResult } from "@shared/contracts/directory";
import { readAnnualMembership } from "../dues/annual-membership";
import { inRoster, rosterName } from "./roster";

export class DirectoryStorage {
  async getDirectoryAlumni(viewer: User, q?: string): Promise<DirectoryResult> {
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
    const term = q?.trim();
    const [{ total }] = await db.select({ total: count() }).from(users).where(visible);
    const rows = await db
      .select({
        id: users.id,
        name: rosterName,
        profileImage: users.profileImage,
        generation: users.generation,
        department: users.department,
        admissionDate: users.admissionDate,
        graduationDate: users.graduationDate,
        position: users.alumniPosition,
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
      .orderBy(asc(users.generation), asc(users.alumniName), asc(users.id))
      .limit(5000);

    const memberIds = rows.filter((row) => row.isMatched).map((row) => row.id);
    const memberships = memberIds.length ? await readAnnualMembership(pool, memberIds) : [];
    const rightsMemberIds = new Set(
      memberships.filter(({ status }) => status.eligible === true).map(({ id }) => id),
    );

    return {
      total,
      scope,
      hasScope: true,
      alumni: rows.map((row) => ({
        name: row.name,
        profileImage: row.isMatched ? row.profileImage : null,
        generation: row.generation ?? "",
        department: row.department ?? "",
        ...directoryAcademicDetails(row),
        position: row.position,
        isMatched: row.isMatched,
        isRightsMember: rightsMemberIds.has(row.id),
      })),
    };
  }
}
