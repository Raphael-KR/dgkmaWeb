import { emptyPostDocument, type PostDocument } from "@shared/contracts/post-document";
import { posts, categories, users, type Post } from "../../db/schema";
import { and, eq, sql, or } from "drizzle-orm";
import { db } from "../../db";
import { affiliationAtWriting } from "../content/author-affiliation";
import { noticeCategory, type NoticeData, type NoticeType } from "@shared/contracts/notices";
import type { EventsStorageContract, DirectNoticeWrite } from "./storage-contract";

export class EventsStorage implements EventsStorageContract {
  async commitDirectNotice(
    authorId: string,
    input: DirectNoticeWrite,
  ): Promise<{ id: number } | "forbidden" | "missing" | "conflict"> {
    const { target, eventType, requestId, title, content } = input;
    return db.transaction(async (tx) => {
      // Hold the permission check through the write, including concurrent demotion.
      const [access] = await tx
        .select({ admin: users.isAdmin, verified: users.isVerified })
        .from(users)
        .where(eq(users.id, authorId))
        .for("share");
      if (!access?.admin || !access.verified) return "forbidden" as const;
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`notice:${authorId}:${eventType}`}, 0))`,
      );
      const editing = target?.kind === "published";
      const [category] = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.name, noticeCategory(eventType)), eq(categories.isActive, true)))
        .for("share");
      if (!category) return "conflict" as const;
      const [current] = target
        ? await tx
            .select({
              revision: posts.revision,
              published: posts.isPublished,
              data: posts.eventData,
              categoryId: posts.categoryId,
            })
            .from(posts)
            .where(and(eq(posts.id, target.id), eq(posts.authorId, authorId)))
            .for("update")
        : [];
      if (target) {
        if (!current?.data) return "missing" as const;
        if (current.data.eventType !== eventType || current.categoryId !== category.id)
          return "conflict" as const;
        if (!editing && current.published && current.data.directKey === requestId)
          return { id: target.id };
        if (current.revision !== target.revision || current.published !== editing)
          return "conflict" as const;
      }
      if (!editing) {
        const [duplicate] = await tx
          .select({ id: posts.id })
          .from(posts)
          .where(
            and(
              eq(posts.authorId, authorId),
              eq(posts.isPublished, true),
              sql`${posts.eventData}->>'eventType' = ${eventType}`,
              or(
                sql`${posts.eventData}->>'directKey' = ${requestId}`,
                and(eq(posts.title, title), eq(posts.content, content)),
              ),
            ),
          )
          .limit(1);
        if (duplicate) return duplicate;
      }
      const data: NoticeData = {
        schemaVersion: 1,
        eventType,
        facts: null,
        questions: [],
        sources: current?.data?.sources ?? [],
        fieldSources: current?.data?.fieldSources,
        directKey: editing ? current?.data?.directKey : requestId,
      };
      const values = { title, content, eventData: data, sourceText: null, updatedAt: new Date() };
      const publication = {
        isPublished: true,
        publishedAt: new Date(),
        authorAffiliation: affiliationAtWriting(authorId),
      };
      if (target) {
        const [updated] = await tx
          .update(posts)
          .set({ ...values, ...(editing ? {} : publication), revision: sql`${posts.revision} + 1` })
          .where(
            and(
              eq(posts.id, target.id),
              eq(posts.authorId, authorId),
              eq(posts.revision, target.revision),
              eq(posts.isPublished, editing),
            ),
          )
          .returning({ id: posts.id });
        return updated ?? ("conflict" as const);
      }
      const [created] = await tx
        .insert(posts)
        .values({ ...values, ...publication, authorId, categoryId: category.id })
        .returning({ id: posts.id });
      return created;
    });
  }

  async getNoticeDraft(authorId: string, type: NoticeType): Promise<Post> {
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`notice:${authorId}:${type}`}, 0))`,
      );
      const [existing] = await tx
        .select()
        .from(posts)
        .where(
          and(
            eq(posts.authorId, authorId),
            eq(posts.isPublished, false),
            sql`${posts.eventData}->>'eventType' = ${type}`,
          ),
        );
      if (existing) return existing;
      const [category] = await tx
        .select()
        .from(categories)
        .where(and(eq(categories.name, noticeCategory(type)), eq(categories.isActive, true)));
      if (!category) throw new Error("Notice category unavailable");
      const [draft] = await tx
        .insert(posts)
        .values({
          title: "",
          content: emptyPostDocument(),
          authorId,
          categoryId: category.id,
          isPublished: false,
          sourceText: "",
          eventData: { schemaVersion: 1, eventType: type, facts: null, questions: [], sources: [] },
        })
        .returning();
      return draft;
    });
  }
  async getOwnNotice(id: number, authorId: string): Promise<Post | undefined> {
    const [row] = await db
      .select()
      .from(posts)
      .where(and(eq(posts.id, id), eq(posts.authorId, authorId)));
    return row?.eventData ? row : undefined;
  }
  async saveNotice(
    id: number,
    authorId: string,
    revision: number,
    data: {
      sourceText?: string;
      eventData: NoticeData;
      title: string;
      content: PostDocument;
    },
  ): Promise<Post | undefined> {
    const [row] = await db
      .update(posts)
      .set({ ...data, revision: sql`${posts.revision} + 1`, updatedAt: new Date() })
      .where(
        and(
          eq(posts.id, id),
          eq(posts.authorId, authorId),
          eq(posts.revision, revision),
          eq(posts.isPublished, false),
        ),
      )
      .returning();
    return row;
  }
  async publishNotice(id: number, authorId: string, revision: number): Promise<Post | undefined> {
    const [row] = await db
      .update(posts)
      .set({
        isPublished: true,
        authorAffiliation: affiliationAtWriting(authorId),
        publishedAt: new Date(),
        updatedAt: new Date(),
        sourceText: null,
        revision: sql`${posts.revision} + 1`,
      })
      .where(
        and(
          eq(posts.id, id),
          eq(posts.authorId, authorId),
          eq(posts.revision, revision),
          eq(posts.isPublished, false),
        ),
      )
      .returning();
    return row;
  }
  async deleteNoticeDraft(id: number, authorId: string, revision: number): Promise<boolean> {
    const rows = await db
      .delete(posts)
      .where(
        and(
          eq(posts.id, id),
          eq(posts.authorId, authorId),
          eq(posts.revision, revision),
          eq(posts.isPublished, false),
          sql`${posts.eventData} IS NOT NULL`,
        ),
      )
      .returning({ id: posts.id });
    return rows.length === 1;
  }
  async updatePublishedNotice(
    id: number,
    authorId: string,
    revision: number,
    data: {
      eventData: NoticeData;
      title: string;
      content: PostDocument;
    },
  ): Promise<Post | undefined> {
    const [row] = await db
      .update(posts)
      .set({
        ...data,
        sourceText: null,
        revision: sql`${posts.revision} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(posts.id, id),
          eq(posts.authorId, authorId),
          eq(posts.revision, revision),
          eq(posts.isPublished, true),
          sql`${posts.eventData} IS NOT NULL`,
        ),
      )
      .returning();
    return row;
  }
}
