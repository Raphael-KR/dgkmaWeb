import type { Express } from "express";
import { publicInfoPath } from "@shared/contracts/public-info";
import { koreaCalendarDay } from "@shared/domain/korea-date";
import { ZodError } from "zod";
import { pool } from "../../db";
import { getErrorType } from "../../lib/safe-logging";
import { readPublicInfo } from "./read";

export function registerPublicInfoRoutes(app: Express) {
  app.get(publicInfoPath, async (_req, res) => {
    res.set("Cache-Control", "no-store");
    const day = koreaCalendarDay();
    const target = process.env.REPLIT_DEPLOYMENT === "1" ? "neondb" : "heliumdb";
    try {
      return res.json(await readPublicInfo(pool, day, target));
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : null;
      console.error("Public information unavailable", {
        day,
        target,
        type: getErrorType(error),
        sqlState: typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : null,
        issues: error instanceof ZodError ? error.issues.map((issue) => issue.code) : undefined,
      });
      return res.status(503).json({ message: "공개 안내를 불러오지 못했습니다." });
    }
  });
}
