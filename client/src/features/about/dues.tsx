import { usePublicInfo } from "@/lib/use-public-info";
import type { PublicInfo } from "@shared/contracts/public-info";
import { PublicHeading } from "@/components/public-heading";
import { useScrollToTop } from "@/hooks/use-scroll-to-top";
import { PublicLayout } from "@/app/layout/public-layout";
import { Card, CardContent } from "@/components/ui/card";
import { trackEvent } from "@/lib/analytics";
import { usePublicPageSeo } from "@/lib/seo";

function groupedRates(rates: PublicInfo["dues"]["rates"]) {
  const groups = new Map<string, { offices: string[]; monthly: number; annual: number }>();
  for (const { role, monthly, annual } of rates) {
    const key = [monthly, annual].join("-");
    const group = groups.get(key) ?? { offices: [], monthly, annual };
    group.offices.push(role);
    groups.set(key, group);
  }
  return Array.from(groups.values());
}

export default function AboutDues() {
  usePublicPageSeo("/about/dues");
  useScrollToTop();
  const { info, year, loading } = usePublicInfo();
  const published = info?.dues.status === "published";
  const benefits = published ? info.annual : null;
  return (
    <PublicLayout>
      <div className="public-page">
        <PublicHeading title={`${year}년 회비 안내`} eyebrow="DUES">
          {published ? (
            <p className="text-sm text-gray-600 mt-3">
              송금 전{" "}
              <a
                href="/profile#payment-section"
                className="tp-text-emphasis underline underline-offset-2"
              >
                내 회비 납부 내역
              </a>
              에서 올해 납부액과 최종 정산 일시를 확인해 주세요. 이미 낸 회비가 보이지 않으면 다시
              송금하지 말고 아래 카카오톡으로 문의해 주세요.
            </p>
          ) : (
            <p role="status" className="text-sm text-gray-600 mt-3">
              {loading
                ? "회비 기준을 확인하고 있습니다."
                : info?.dues.status === "pending"
                  ? `${year}년 회비는 아직 부과되지 않았습니다. 확정 후 안내해 드립니다.`
                  : "회비 기준을 확인할 수 없습니다. 송금 전 사무국에 문의해 주세요."}
            </p>
          )}
        </PublicHeading>

        {published && (
          <>
            <Card className="mb-6 border-l-4 tp-border-accent">
              <CardContent className="p-6">
                <h2 className="public-card-title mb-3">회비 납부와 권리회원 기준</h2>
                <div className="text-sm text-gray-700 leading-relaxed space-y-3">
                  <p>
                    동문회 회원은 올해 회비로 낸 총액이 아래 두 기준 중 하나를 충족하면 권리회원이
                    됩니다. 연중에 입회해도 회비는 1월부터 계산합니다. 지난해 미납액은 올해 회비에
                    더하지 않습니다.
                  </p>
                  <ul className="space-y-1 list-disc list-outside ml-5">
                    <li>
                      <strong>월납</strong>은 1월부터 이번 달까지 직책별 최소 월회비를 합한 금액
                      이상입니다. 납부 기한은 매월 10일입니다.
                    </li>
                    <li>
                      <strong>연납</strong>은 해당 직책의 연납 기준액 이상입니다.
                    </li>
                  </ul>
                  <p>
                    회원 자격이 이어지는 동안 전월까지 납부 기준을 충족한 분은 이번 달 10일까지
                    권리를 유지합니다. 전년도 12월의 권리도 1월 10일까지 이어집니다. 매월 11일부터는
                    이번 달 회비까지 포함해 판정합니다.
                  </p>
                </div>
              </CardContent>
            </Card>

            <Card className="mb-6">
              <CardContent className="p-6">
                <h2 className="public-card-title mb-2">직책별 회비</h2>
                <p className="text-sm text-gray-700 mb-4 leading-relaxed">
                  올해 맡은 본회 직책 중 회비가 가장 높은 직책의 기준을 1월부터 적용합니다. 이미 낸
                  회비는 그대로 인정합니다. 명예회장 직함만 있으면 일반회원 기준을 적용합니다.
                </p>
                <div className="overflow-x-auto -mx-2 px-2">
                  <table className="w-full text-sm min-w-[420px]">
                    <thead>
                      <tr className="border-b text-left">
                        <th className="py-3 px-2 font-semibold tp-text-body">직책</th>
                        <th className="py-3 px-2 font-semibold tp-text-body">월납</th>
                        <th className="py-3 px-2 font-semibold tp-text-body">연납</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-gray-700">
                      {groupedRates(info.dues.rates).map(({ offices, monthly, annual }) => (
                        <tr key={offices.join("-")}>
                          <td className="py-3 px-2 font-medium">{offices.join("·")}</td>
                          <td className="py-3 px-2">{monthly.toLocaleString("ko-KR")}원 이상</td>
                          <td className="py-3 px-2">{annual.toLocaleString("ko-KR")}원 이상</td>
                        </tr>
                      ))}
                      <tr>
                        <td className="py-3 px-2 font-medium">명예회원</td>
                        <td className="py-3 px-2">0원</td>
                        <td className="py-3 px-2">0원</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p className="text-sm text-gray-700 mt-3">
                  명예회원은 회비를 내더라도 권리회원으로 전환되지 않습니다.
                </p>
                <a
                  href="/about/bylaws/regulations"
                  className="inline-block mt-2 text-sm tp-text-emphasis underline underline-offset-2"
                >
                  회원관리 및 회계 규정 제7~12조와 별표 1 보기
                </a>
              </CardContent>
            </Card>

            <Card className="mb-6">
              <CardContent className="p-6">
                <h2 className="public-card-title mb-3">회비 납부 계좌</h2>
                <div className="overflow-x-auto -mx-2 px-2">
                  <table className="w-full text-sm min-w-[360px]">
                    <tbody className="divide-y divide-gray-100">
                      <tr>
                        <td className="py-3 px-2 font-medium tp-text-body w-32">은행</td>
                        <td className="py-3 px-2 text-gray-700">{info.profile.account.bank}</td>
                      </tr>
                      <tr>
                        <td className="py-3 px-2 font-medium tp-text-body">계좌번호</td>
                        <td className="py-3 px-2 text-gray-700 font-mono">
                          {info.profile.account.number}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-3 px-2 font-medium tp-text-body">예금주</td>
                        <td className="py-3 px-2 text-gray-700">{info.profile.account.holder}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-gray-500 mt-3">
                  ※ 송금 시 입금자명에 <strong>'졸업기수 이름 회비'</strong>(예: 16기 박종웅 회비)를
                  적어 주세요.
                </p>
                <p className="text-xs text-gray-500 mt-2 leading-relaxed">
                  이미 낸 금액을 제외하고 부족한 금액만 보내 주세요.
                </p>
              </CardContent>
            </Card>
          </>
        )}
        {benefits && (
          <Card className="mb-6">
            <CardContent className="p-6">
              <h2 className="public-card-title mb-4">{year}년 권리회원 혜택</h2>

              <div className="mb-5">
                <h3 className="font-semibold tp-text-body mb-2">가. 경조사(부고/혼인) 지원</h3>
                <ul className="dues-reference-list">
                  {info?.support && <li>{info.support.familyScope}</li>}
                  <li>{benefits.announcement}</li>
                  <li>
                    {benefits.giftCondition} {benefits.president} 회장이 사비로{" "}
                    <strong>{benefits.personalGift.toLocaleString("ko-KR")}원을 부조</strong>합니다.
                  </li>
                  <li>
                    문자·화환·근조기 비용은 신청자가 별도로 부담합니다.{" "}
                    <a
                      href="/about/condolence"
                      className="tp-text-emphasis underline underline-offset-2"
                    >
                      경조사 신청 안내
                    </a>
                  </li>
                </ul>
              </div>

              <div className="mb-5">
                <h3 className="font-semibold tp-text-body mb-2">나. 권리회원 단톡방 초대</h3>
                <ul className="dues-reference-list">
                  {benefits.benefits.map((text) => (
                    <li key={text}>{text}</li>
                  ))}
                </ul>
              </div>

              <div>
                <h3 className="font-semibold tp-text-body mb-2">다. 동문 연락처 요청</h3>
                <ul className="dues-reference-list">
                  {benefits.contactRequests.map((text) => (
                    <li key={text}>{text}</li>
                  ))}
                </ul>
              </div>
            </CardContent>
          </Card>
        )}
        <Card className="mb-6">
          <CardContent className="p-6">
            <h2 className="public-card-title mb-3">회비 사용 내역</h2>
            <p className="text-sm text-gray-700 mb-3">
              납부된 회비는{" "}
              <a href="/about/bylaws" className="tp-text-emphasis underline underline-offset-2">
                동국대학교한의과대학동문회 회칙
              </a>{" "}
              제4조 사업과 제22조 재정 규정에 따라 다음 용도로 집행됩니다.
            </p>
            <ul className="space-y-2 text-gray-700 text-sm list-disc list-inside">
              <li>모교의 발전에 기여하는 사업</li>
              <li>한의학의 정신과 가치를 널리 알리고 발전시키는 사업</li>
              <li>공공복리 증진과 국민 건강 증대에 기여하는 사업</li>
              <li>회원 상호 간 협력과 내외 상생을 촉진하는 사업 (정기총회·친목 모임 등)</li>
              <li>회원 경조사 지원 (문자 / 화환 / 근조기 발송 등)</li>
              <li>동문회 운영 및 디지털 플랫폼 유지비</li>
            </ul>
            <p className="text-xs text-gray-500 mt-4 leading-relaxed">
              회계연도는 전년도 정기총회부터 차기 정기총회까지이며 (회칙 제23조), 매년 정기총회에서
              결산 내역을 보고드립니다.
            </p>
          </CardContent>
        </Card>

        {info && (
          <div className="tp-bg-muted border rounded-lg p-5 text-sm text-gray-700">
            궁금한 점은{" "}
            <a
              href={info.profile.contact.inquiryUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold tp-text-emphasis underline underline-offset-2"
              onClick={() =>
                trackEvent("external_contact_clicked", {
                  destination: "kakao",
                  source: "dues",
                })
              }
            >
              {info.profile.contact.inquiryPerson}에게 카카오톡으로 문의
            </a>
            해 주세요. 감사합니다.
          </div>
        )}
      </div>
    </PublicLayout>
  );
}
