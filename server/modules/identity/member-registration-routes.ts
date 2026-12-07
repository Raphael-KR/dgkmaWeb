import type { Express, Request, Response } from "express";
import {
  MEMBER_DETAILS_ENDPOINT,
  currentRegistrationTerms,
  memberRegistrationUpdateSchema,
  type OwnBirthDate,
} from "@shared/contracts/member-registration";
import type { RouteContext } from "../../lib/route-context";
import { getErrorType } from "../../lib/safe-logging";

export function registerMemberRegistrationRoutes(app: Express, context: RouteContext) {
  const { getOwnRegistrationDetails, saveOwnRegistrationDetails } =
    context.memberRegistrationStorage;
  async function handle(req: Request, res: Response) {
    res.set("Cache-Control", "no-store");
    const userId = req.session.userId;
    if (!userId) return res.status(401).json({ message: "회원 로그인이 필요합니다." });
    try {
      const tags = context.getRegistrationTerms();
      const terms = currentRegistrationTerms(req.session.memberServiceTerms, tags);
      if (req.method === "GET" || req.method === "HEAD") {
        const registration = terms ? await getOwnRegistrationDetails(userId) : null;
        if (terms && !registration) return res.sendStatus(403);
        const details = registration?.details ?? null;
        if (req.query.field === "birthDate")
          return res.json({ birthDate: details?.birthDate ?? null } satisfies OwnBirthDate);
        return res.json({
          details,
          termsAvailable: Boolean(tags),
          hasCurrentTerms: Boolean(terms),
        });
      }
      if (!req.is("application/json")) return res.sendStatus(415);
      const data = memberRegistrationUpdateSchema.safeParse(req.body);
      if (!data.success) {
        const affiliationError = data.error.issues.find((issue) => issue.path[0] === "affiliation");
        if (affiliationError) return res.status(400).json({ message: affiliationError.message });
        return res.status(400).json({ message: "생년월일과 현재 주소를 확인해 주세요." });
      }
      if (!terms) {
        return res
          .status(403)
          .json({ message: "카카오에서 현재 가입 동의 항목을 확인한 뒤 저장해 주세요." });
      }
      const updated = await saveOwnRegistrationDetails(
        userId,
        data.data.details,
        terms,
        data.data.affiliation,
        data.data.expected,
      );
      if (!updated && data.data.expected)
        return res
          .status(409)
          .json({ message: "계정 정보가 변경되었습니다. 계정 관리를 다시 열어 주세요." });
      return updated ? res.json(updated) : res.sendStatus(403);
    } catch (error) {
      console.error("Member registration details operation failed", {
        method: req.method,
        errorType: getErrorType(error),
      });
      return res.status(500).json({ message: "등록 명부 정보를 처리할 수 없습니다." });
    }
  }

  app.route(MEMBER_DETAILS_ENDPOINT).get(handle).put(handle);
}
