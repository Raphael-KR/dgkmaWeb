import type { Express } from "express";
import { publicInfoPath } from "@shared/contracts/public-info";
import { koreaCalendarDay } from "@shared/domain/korea-date";
import { originalPublicInfo } from "@shared/public-info-source";
import { pool } from "../../db";
import { readPublicInfo } from "./read";

export function registerPublicInfoRoutes(app: Express) {
  if (process.env.REPLIT_DEPLOYMENT === "1" || process.env.PGDATABASE !== "heliumdb") return;

  app.get(publicInfoPath, async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const day = koreaCalendarDay();
      const {
        rows: [target],
      } = await pool.query(
        `SELECT current_database() AS db,
           to_regclass('public.association_profiles') IS NOT NULL AS profiles,
           to_regclass('public.association_benefits') IS NOT NULL AS benefits`,
      );
      if (target.db !== "heliumdb" || target.profiles !== target.benefits) {
        throw new Error("Invalid public information database");
      }
      if (!target.profiles) return res.json(originalPublicInfo(day));
      const {
        rows: [state],
      } = await pool.query(
        `SELECT EXISTS (SELECT FROM public.association_profiles)
             OR EXISTS (SELECT FROM public.association_benefits) AS started`,
      );
      return res.json(state.started ? await readPublicInfo(pool, day) : originalPublicInfo(day));
    } catch {
      return res.status(503).json({ message: "공개 안내를 불러오지 못했습니다." });
    }
  });
}
