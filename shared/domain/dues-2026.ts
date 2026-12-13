// 회원관리 및 회계 규정 별표 1. 다른 연도는 그해에 확인된 기준을 입력받는다.
const vicePresidentRate = { monthly: 30_000, annual: 400_000 };
export const schedule2026 = {
  year: 2026,
  rates: {
    일반회원: { monthly: 2_000, annual: 50_000 },
    이사: { monthly: 10_000, annual: 200_000 },
    감사: vicePresidentRate,
    총회의장: vicePresidentRate,
    부회장: vicePresidentRate,
    수석부회장: { monthly: 50_000, annual: 600_000 },
    회장: { monthly: 100_000, annual: 1_200_000 },
  },
};
