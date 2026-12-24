import { usePublicInfo } from "@/lib/use-public-info";
import { formatKoreanCalendarDate } from "@shared/domain/korea-date";
import { PublicHeading } from "@/components/public-heading";
import { useScrollToTop } from "@/hooks/use-scroll-to-top";
import { PublicLayout } from "@/app/layout/public-layout";
import { Card, CardContent } from "@/components/ui/card";
import { Heart } from "lucide-react";
import { trackEvent } from "@/lib/analytics";
import { usePublicPageSeo } from "@/lib/seo";

export default function AboutCondolence() {
  usePublicPageSeo("/about/condolence");

  useScrollToTop();
  const { info, loading } = usePublicInfo();
  const support = info?.support;
  const account = info?.profile.account;
  if (!info || !support || !account) {
    return (
      <PublicLayout>
        <div className="public-page">
          <PublicHeading title="회원 경조사 신청 안내" eyebrow="CONDOLENCE" size="section" />
          <p role="status">
            {loading
              ? "경조사 안내를 불러오고 있습니다."
              : "경조사 지원 기준을 확인할 수 없습니다. 입금 전 사무국에 문의해 주세요."}
          </p>
        </div>
      </PublicLayout>
    );
  }

  return (
    <PublicLayout>
      <div className="public-page">
        <PublicHeading title="회원 경조사 신청 안내" eyebrow="CONDOLENCE" size="section">
          <p className="text-sm text-gray-600 mt-3">문자 · 화환 · 근조기 신청 절차를 안내합니다.</p>
        </PublicHeading>

        <Card className="mb-6 border-l-4 tp-border-accent">
          <CardContent className="p-6">
            <h2 className="public-card-title mb-3">경조사 지원 대상</h2>
            <p className="font-medium leading-relaxed mb-2">{support.familyScope}</p>
            <p className="text-sm text-gray-700 leading-relaxed">{support.eligibility}</p>
            {support.effectiveFrom && (
              <p className="text-xs text-gray-500 mt-3">
                {formatKoreanCalendarDate(support.effectiveFrom)} 시행
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="mb-6">
          <CardContent className="p-6">
            <h2 className="public-card-title mb-4">신청 절차</h2>

            <ol className="space-y-6">
              <li>
                <h3 className="font-semibold tp-text-body mb-2">1단계. 홈페이지 가입과 신상신고</h3>
                <p className="text-sm text-gray-700 leading-relaxed">
                  처음 방문하셨다면{" "}
                  <a href="/about/join" className="tp-text-emphasis underline underline-offset-2">
                    카카오 간편가입
                  </a>
                  으로 동문회에 가입하고 회원 신상신고를 마쳐 주세요. 이미 가입하셨다면 로그인해
                  주세요.
                </p>
              </li>

              <li>
                <h3 className="font-semibold tp-text-body mb-2">2단계. 내 회비 확인</h3>
                <p className="text-sm text-gray-700 leading-relaxed">
                  <a
                    href="/profile#payment-section"
                    className="tp-text-emphasis underline underline-offset-2"
                  >
                    내 회비 납부 내역
                  </a>
                  에서 올해 납부액을 확인한 뒤{" "}
                  <a href="/about/dues" className="tp-text-emphasis underline underline-offset-2">
                    {info.dues.status === "published"
                      ? "직책별 월납·연납 기준과 납부 방법"
                      : "회비 안내"}
                  </a>
                  에서 자세한 내용을 확인해 주세요. 이미 권리회원이라면 3단계로 넘어가세요. 납부한
                  회비가 보이지 않으면 다시 송금하지 말고 아래 4단계의 카카오톡으로 문의해 주세요.
                </p>
              </li>

              <li>
                <h3 className="font-semibold tp-text-body mb-2">3단계. 신청 항목 비용 입금</h3>
                <div className="overflow-x-auto -mx-2 px-2 mb-4">
                  <table className="w-full text-sm min-w-[360px]">
                    <thead>
                      <tr className="border-b text-left">
                        <th className="py-3 px-2 font-semibold tp-text-body">항목</th>
                        <th className="py-3 px-2 font-semibold tp-text-body">비용</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-gray-700">
                      {support.fees.map(({ label, won }) => (
                        <tr key={label}>
                          <td className="py-3 px-2 font-medium">{label}</td>
                          <td className="py-3 px-2">{won.toLocaleString("ko-KR")}원</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="support-note">
                  <p>
                    <strong>
                      {account.shortBank} {account.number} {account.holder}
                    </strong>
                  </p>
                  <p>
                    입금자명: <strong>졸업기수+이름+신청항목</strong>
                    <span className="text-gray-500"> (예: 00기홍길동문자)</span>
                  </p>
                </div>
              </li>

              <li>
                <h3 className="font-semibold tp-text-body mb-2">
                  4단계. 홈페이지 게시 및 발송 요청
                </h3>
                <p className="text-sm text-gray-700 leading-relaxed">
                  경조사 내용을{" "}
                  <a
                    href={info.profile.contact.inquiryUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold tp-text-emphasis underline underline-offset-2"
                    onClick={() =>
                      trackEvent("external_contact_clicked", {
                        destination: "kakao",
                        source: "condolence",
                      })
                    }
                  >
                    {info.profile.contact.inquiryPerson}에게 카카오톡으로 전달
                  </a>
                  하고 문자·화환·근조기 발송을 요청해 주세요.
                </p>
                <ul className="mt-3 space-y-2 text-sm text-gray-700 list-disc list-outside ml-5">
                  <li>권리회원의 경조사는 홈페이지와 권리회원 단톡방에 알려드립니다.</li>
                  <li>일반회원은 본인의 경조사를 홈페이지 게시판에 직접 올려 주세요.</li>
                </ul>
              </li>

              <li>
                <h3 className="font-semibold tp-text-body mb-2">5단계. 문자 발송 승인</h3>
                <p className="text-sm text-gray-700 leading-relaxed">
                  문자를 신청한 경우 카카오톡으로 전달받은 <strong>발송 문구 시안</strong>을 확인해
                  주세요. 홈페이지에 가입하지 않은 동문도 문자만 보고 알 수 있도록 경조사 내용,
                  일시, 장소와 문의 방법이 모두 들어 있는지 확인한 뒤 발송을 승인해 주세요. 승인 후
                  발송한 문자 내용에 대해서는 동문회가 책임지지 않습니다.
                </p>
              </li>
            </ol>
          </CardContent>
        </Card>

        <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950 leading-relaxed">
          <strong className="block mb-1">입금 시 꼭 확인해 주세요</strong>
          문자(장문)·근조기·화환 비용은 신청자가 부담합니다. 회비와 각 신청 항목의 비용은 따로 보내
          주세요.
        </div>

        <Card className="mb-6">
          <CardContent className="p-6">
            <h2 className="public-card-title mb-4">FAQ</h2>
            <ol className="space-y-3 text-sm text-gray-700 list-decimal list-outside ml-5">
              <li>
                졸업생 전체 문자는 단문 약 {support.textEstimates.short.toLocaleString("ko-KR")}원,
                장문 약 {support.textEstimates.long.toLocaleString("ko-KR")}원의 실비가 발생합니다.
              </li>
              <li>
                문자에 홈페이지 게시글 링크가 있어도 가입 승인을 받은 회원만 로그인 후 글을 볼 수
                있습니다.
              </li>
              <li>
                동문회 문자를 받지 않으려면 졸업기수, 입학학번, 성함과 함께 문자 수신 거부 의사를
                문자메시지로 보내 주세요.
              </li>
            </ol>
          </CardContent>
        </Card>

        <div className="tp-bg-muted border rounded-lg p-6 flex items-start gap-4">
          <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0">
            <Heart className="text-red-600" size={20} />
          </div>
          <p className="text-sm text-gray-700 leading-relaxed">
            동문 여러분의 기쁨과 슬픔에 항상 함께하겠습니다. 자세한 사항은 동문회 카카오톡으로
            문의해 주세요.
          </p>
        </div>
      </div>
    </PublicLayout>
  );
}
