import type { Express, Request, Response } from "express";
import {
  matchesRegistrationTerms,
  memberRegistrationUpdateSchema,
} from "@shared/contracts/member-registration";
import type { RouteContext } from "../../lib/route-context";
import { getErrorType } from "../../lib/safe-logging";

const path = "/api/users/registration-details";

export function registerMemberRegistrationRoutes(app: Express, context: RouteContext) {
  const { getOwnRegistrationDetails, saveOwnRegistrationDetails } =
    context.memberRegistrationStorage;
  async function handle(req: Request, res: Response) {
    res.set("Cache-Control", "no-store");
    const userId = req.session.userId;
    if (!userId) return res.status(401).json({ message: "회원 로그인이 필요합니다." });
    try {
      const tags = context.getRegistrationTerms();
      const terms = req.session.memberServiceTerms;
      if (req.method === "GET" || req.method === "HEAD") {
        if (!matchesRegistrationTerms(terms, tags)) {
          return res.json({ details: null, termsAvailable: Boolean(tags), hasCurrentTerms: false });
        }
        const registration = await getOwnRegistrationDetails(userId);
        if (!registration) return res.sendStatus(403);
        return res.json({ ...registration, termsAvailable: true, hasCurrentTerms: true });
      }
      if (!req.is("application/json")) return res.sendStatus(415);
      const data = memberRegistrationUpdateSchema.safeParse(req.body);
      if (!data.success)
        return res.status(400).json({ message: "생년월일과 현재 주소를 확인해 주세요." });
      if (!matchesRegistrationTerms(terms, tags)) {
        return res
          .status(403)
          .json({ message: "카카오에서 현재 가입 동의 항목을 확인한 뒤 저장해 주세요." });
      }
      const updated = await saveOwnRegistrationDetails(userId, data.data.details, terms);
      return updated ? res.json(updated) : res.sendStatus(403);
    } catch (error) {
      console.error("Member registration details operation failed", {
        method: req.method,
        errorType: getErrorType(error),
      });
      return res.status(500).json({ message: "등록 명부 정보를 처리할 수 없습니다." });
    }
  }

  app.route(path).get(handle).put(handle);
}
