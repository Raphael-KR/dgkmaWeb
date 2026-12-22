import { createHash, randomUUID } from "node:crypto";
import type { Express, Response } from "express";
import { find } from "linkifyjs";
import { z } from "zod";
import {
  directNoticeSchema,
  type DirectNoticeInput,
  type DirectNoticePreview,
} from "@shared/contracts/notices";
import { saveNoticeCorrectionSchema } from "@shared/contracts/post-management";
import {
  type PostDocument,
  postDocumentText,
  postDocumentFilePaths,
  postDocumentImagePaths,
} from "@shared/contracts/post-document";
import {
  normalizePostDocument,
  PostDocumentError,
  postDocumentFromMarkdown,
} from "@shared/editor/post-document";
import { safePostLink } from "@shared/post-link";
import { getErrorType } from "../../lib/safe-logging";
import type { IStorage } from "../../lib/storage-contract";
import { NoticeGenerationError } from "./notice-extraction";
import { signToken, verifyToken } from "./notice-token";

function plainDocument(body: string): PostDocument {
  // Preserve the submitted text, including line breaks and Markdown punctuation.
  const content: PostDocument["content"] = [];
  const lines = body.split(/\r\n?|\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i) content.push({ type: "hardBreak" });
    let start = 0;
    for (const match of find(line, "url", { defaultProtocol: "https" })) {
      if (!/^https?:\/\//i.test(match.href) || !safePostLink(match.href)) continue;
      if (start < match.start) content.push({ type: "text", text: line.slice(start, match.start) });
      content.push({
        type: "text",
        text: match.value,
        marks: [{ type: "link", attrs: { href: match.href } }],
      });
      start = match.end;
    }
    if (start < line.length) content.push({ type: "text", text: line.slice(start) });
  }
  return normalizePostDocument({ type: "doc", content: [{ type: "paragraph", content }] });
}

function documentFor(input: DirectNoticeInput) {
  const doc =
    input.format === "text" ? plainDocument(input.body) : postDocumentFromMarkdown(input.body);
  if (
    !postDocumentText(doc) ||
    postDocumentFilePaths(doc).length ||
    postDocumentImagePaths(doc).length
  )
    throw new NoticeGenerationError("파일과 이미지를 제외한 본문을 입력해 주세요.", 400);
  return doc;
}

function documentHash(content: PostDocument) {
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}
function fail(res: Response, error: unknown) {
  if (error instanceof z.ZodError || error instanceof PostDocumentError)
    return res
      .status(400)
      .json({ message: "제목과 본문의 길이, 링크, 입력 형식을 확인해 주세요." });
  if (error instanceof NoticeGenerationError)
    return res.status(error.status).json({ message: error.message });
  console.error("Direct notice request failed", { errorType: getErrorType(error) });
  return res.status(500).json({
    message: "처리 결과를 확인할 수 없습니다. 다시 게시하기 전에 게시판을 확인해 주세요.",
  });
}
const forbidden = (res: Response) => res.status(403).json({ message: "관리자 권한이 필요합니다." });
const missing = (res: Response) =>
  res.status(404).json({ message: "본인이 작성한 경조사를 찾을 수 없습니다." });
const conflict = (res: Response) =>
  res.status(409).json({ message: "글의 상태나 문안이 바뀌었습니다. 새로 확인해 주세요." });

// Mounted behind the same verified session, authentication and no-store guards as AI notices.
export function registerDirectNotices(app: Express, storage: IStorage) {
  app.post("/api/posts/notices/direct/preview", async (req, res) => {
    try {
      const authorId = req.session.userId!;
      if (!(await storage.getUser(authorId))?.isAdmin) return forbidden(res);
      const input = directNoticeSchema.parse(req.body);
      const { target } = input;
      if (target) {
        const post = await storage.getOwnNotice(target.id, authorId);
        if (!post?.eventData || post.authorId !== authorId) return missing(res);
        if (
          post.eventData.eventType !== input.eventType ||
          post.revision !== target.revision ||
          post.isPublished !== (target.kind === "published")
        )
          return conflict(res);
      }
      const content = documentFor(input);
      const preview: DirectNoticePreview = {
        title: input.title,
        content,
        previewToken: signToken(authorId, {
          version: 2,
          expiresAt: Date.now() + 15 * 60_000,
          requestId: randomUUID(),
          input,
          documentHash: documentHash(content),
        }),
      };
      res.json(preview);
    } catch (error) {
      fail(res, error);
    }
  });
  app.post("/api/posts/notices/direct/commit", async (req, res) => {
    try {
      const authorId = req.session.userId!;
      if (!(await storage.getUser(authorId))?.isAdmin) return forbidden(res);
      const { previewToken } = saveNoticeCorrectionSchema.parse(req.body);
      const token = verifyToken(previewToken, authorId, 2);
      const input = directNoticeSchema.parse(token.input);
      const content = documentFor(input);
      if (documentHash(content) !== token.documentHash) return conflict(res);
      const result = await storage.commitDirectNotice(authorId, {
        requestId: token.requestId,
        title: input.title,
        content,
        eventType: input.eventType,
        target: input.target,
      });
      if (result === "forbidden") return forbidden(res);
      if (result === "missing") return missing(res);
      if (result === "conflict") return conflict(res);
      res.json({ id: result.id });
    } catch (error) {
      fail(res, error);
    }
  });
}
