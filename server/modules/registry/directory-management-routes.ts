import { Router, type Express, type Request, type Response } from "express";
import { z } from "zod";
import { ADMIN_DIRECTORY_ENDPOINT } from "@shared/contracts/directory";
import {
  OWN_HISTORY_ENDPOINT,
  accountCorrectionSchema,
} from "@shared/contracts/account-management";
import { storage } from "../../storage";
import { parsePositiveInteger } from "../../lib/route-params";
import { getErrorType } from "../../lib/safe-logging";
import { getAccountHistory } from "../identity/account-change-history";
import { correctManagedAccount, getManagedAccount } from "./managed-account";
import { inRoster } from "./roster";
import { users } from "@shared/schema";
import { db } from "../../db";
import { and, eq } from "drizzle-orm";

function failure(res: Response, error: unknown) {
  console.error("Account management failed", { errorType: getErrorType(error) });
  return res.status(500).json({ message: "회원 정보를 처리하지 못했습니다." });
}

async function history(req: Request, res: Response, memberId: string, audience: "self" | "admin") {
  const input = req.query.before;
  const cursor = typeof input === "string" ? parsePositiveInteger(input) : undefined;
  if (input !== undefined && !cursor)
    return res.status(400).json({ message: "이력 페이지가 올바르지 않습니다." });
  return res.json(await getAccountHistory(memberId, audience, cursor));
}

// Mounted after the registry's /api/admin middleware. The self route never accepts a subject ID.
export function registerDirectoryManagementRoutes(app: Express) {
  app.get(OWN_HISTORY_ENDPOINT, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!req.session.userId) return res.sendStatus(401);
    try {
      return await history(req, res, req.session.userId, "self");
    } catch (error) {
      return failure(res, error);
    }
  });

  const router = Router();
  router.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  router.param("id", (_req, res, next, value: string) => {
    if (!z.string().uuid().safeParse(value).success) return res.sendStatus(400);
    next();
  });
  router.get("/", async (req, res) => {
    try {
      const viewer = await storage.getUser(req.session.userId!);
      if (!viewer?.isAdmin) return res.sendStatus(403);
      return res.json(await storage.getDirectoryAlumni(viewer, undefined, true));
    } catch (error) {
      return failure(res, error);
    }
  });
  router.get("/:id", async (req, res) => {
    try {
      const account = await getManagedAccount(req.params.id);
      return account ? res.json(account) : res.sendStatus(404);
    } catch (error) {
      return failure(res, error);
    }
  });
  router.patch("/:id", async (req, res) => {
    try {
      if (!req.is("application/json")) return res.sendStatus(415);
      const parsed = accountCorrectionSchema.safeParse(req.body);
      if (!parsed.success) {
        const invalidReason = parsed.error.issues.some((issue) => issue.path[0] === "reason");
        return res.status(400).json({
          message: invalidReason
            ? "정정 사유를 한 줄로 1~200자 입력해 주세요."
            : "수정할 항목과 변경 내용을 확인해 주세요.",
        });
      }
      const result = await correctManagedAccount(req.params.id, req.session.userId!, parsed.data);
      if (result === "forbidden") return res.sendStatus(403);
      if (result === "missing") return res.sendStatus(404);
      if (result === "no_account")
        return res.status(409).json({ message: "홈페이지 가입 계정이 없습니다." });
      if (result === "unconfirmed")
        return res.status(409).json({ message: "회원의 최초 기본정보 확인이 필요합니다." });
      if (result === "stale")
        return res
          .status(409)
          .json({ message: "다른 수정이 먼저 저장되었습니다. 계정 관리를 다시 열어 주세요." });
      return res.sendStatus(204);
    } catch (error) {
      return failure(res, error);
    }
  });
  router.get("/:id/history", async (req, res) => {
    try {
      const [target] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(inRoster, eq(users.id, req.params.id)));
      if (!target) return res.sendStatus(404);
      return await history(req, res, target.id, "admin");
    } catch (error) {
      return failure(res, error);
    }
  });
  app.use(ADMIN_DIRECTORY_ENDPOINT, router);
}
