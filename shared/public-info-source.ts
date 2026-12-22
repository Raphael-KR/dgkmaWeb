import { schedule2026 } from "./domain/dues-2026";
// Approved pre-transition display. Seed only, never a fallback for a failed DB read.
import { ASSOCIATION_BANK_ACCOUNT, ASSOCIATION_CONTACT } from "./association";
import { SITE_NAME } from "./site";
import { publicSchedule, type PublicInfo } from "./contracts/public-info";

const { representative, ...contact } = ASSOCIATION_CONTACT;
export const publicProfile = { name: SITE_NAME, contact, account: ASSOCIATION_BANK_ACCOUNT };
export const supportEffectiveFrom = "2026-09-01";
export const baseFamilyScope = "권리회원 본인 및 배우자의 직계 1촌 이내(부모·자녀)";
export const publicSupport = {
  eligibility:
    "경조사 문자·화환·근조기는 권리회원이 신청할 수 있습니다. 동문 본인상이나 회장단이 인정한 예외에 해당하면 권리회원이 아니어도 신청할 수 있습니다. 이 경우 아래 4단계의 카카오톡으로 먼저 문의해 주세요.",
  fees: [
    { label: "문자(장문)", won: 100_000 },
    { label: "근조기", won: 50_000 },
    { label: "화환", won: 80_000 },
  ],
  textEstimates: { short: 30_000, long: 90_000 },
};

export const benefits2026 = {
  announcement:
    "본인 및 배우자 직계 1촌 이내의 경조사를 건당 한 번씩 홈페이지와 권리회원 단톡방에 공지합니다.",
  presidentTerm: 22,
  personalGift: 100_000,
  giftCondition: "홈페이지와 권리회원 단톡방에 공지된 권리회원 본인의 경조사에 한해",
  benefits: [
    "총회 의결권",
    "회장 선거 및 피선거권",
    "회원 간 교류",
    "각종 동문회 사업과 행사 최우선 공지",
    "동문회로의 민원 신청 최우선 반영",
    "생일 축하와 소정의 생일 선물 증정",
    "동문회 사업 참가 기회 우선 부여 (일반회원에게는 특강 강사 자격을 부여하지 않음)",
    "각종 동문회 행사 & 사업에서 우대",
  ],
  contactRequests: [
    "사적이고 비영리적 목적에 한함",
    "동문회에서 연락처 공유를 개인정보주체에게 허락 받고 전달",
    "연간 10명 이상일 때는 이사회 승인 필요",
    "권리회원이 아닌 분의 요청은 원칙적으로 받지 않습니다. 임원이 특별한 사유를 인정하면 회장단의 승인을 거쳐 처리합니다.",
  ],
};

export function originalPublicInfo(asOf: string): PublicInfo {
  const inYear = Number(asOf.slice(0, 4)) === schedule2026.year;
  return {
    asOf,
    profile: publicProfile,
    president: representative,
    support:
      asOf >= supportEffectiveFrom
        ? { ...publicSupport, effectiveFrom: supportEffectiveFrom }
        : null,
    annual: inYear ? { ...benefits2026, president: representative } : null,
    dues: publicSchedule(
      inYear
        ? Object.entries(schedule2026.rates).map(([role, amounts]) => ({ role, ...amounts }))
        : [],
    ),
  };
}
