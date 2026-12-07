import { PublicHeading } from "@/components/public-heading";
import { useScrollToTop } from "@/hooks/use-scroll-to-top";
import { useState } from "react";
import { Link } from "wouter";
import { PublicLayout } from "@/app/layout/public-layout";
import { usePublicPageSeo } from "@/lib/seo";
import { trackEvent } from "@/lib/analytics";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { LoginModal } from "@/features/auth";
import { CheckCircle2, LogIn } from "lucide-react";

const steps = [
  { title: "카카오 로그인", desc: "카카오 계정으로 간편하게 로그인합니다." },
  { title: "졸업생 정보 자동 매칭", desc: "이름·휴대폰 번호로 동문 명부와 자동 대조됩니다." },
  { title: "본인 정보 확인 및 보완", desc: "기수, 연락처 등 누락된 정보를 입력합니다." },
  { title: "관리자 승인", desc: "확인 후 회원으로 승인됩니다 (보통 1~2일 이내)." },
  {
    title: "전체 메뉴 이용",
    desc: "게시판, 동문 명부, 회비 납부 등 모든 메뉴를 이용할 수 있습니다.",
  },
];

const duties = [
  "본회의 회칙 및 결의 사항을 준수할 의무",
  "회비 및 부담금을 납부할 의무",
  "본회의 명예를 훼손하지 않을 의무",
  "본회의 활동에 적극적으로 참여할 의무",
];

export default function AboutJoin() {
  const [loginOpen, setLoginOpen] = useState(false);
  usePublicPageSeo("/about/join");
  useScrollToTop();

  return (
    <PublicLayout>
      <div className="public-page">
        <PublicHeading title="회원가입 안내" eyebrow="JOIN">
          <p className="text-sm text-gray-600 mt-3">
            동국대학교 한의과대학 졸업자 또는 동 대학원 졸업자라면 누구나 회원으로 가입할 수
            있습니다.{" "}
            <Link href="/about/bylaws" className="tp-text-emphasis underline underline-offset-2">
              (회칙 제7조 ~ 제9조)
            </Link>
          </p>
          <a href="/privacy#registration-update" className="text-sm tp-text-emphasis underline">
            가입 개편 후 적용할 개인정보 처리방침과 동의문
          </a>
        </PublicHeading>

        <Card className="mb-8 border-2">
          <CardContent className="p-6 sm:p-8">
            <h2 className="public-card-title mb-4">회원 구성</h2>
            <ul className="space-y-3 text-gray-700">
              <li className="flex gap-2">
                <CheckCircle2 className="tp-text-emphasis flex-shrink-0 mt-0.5" size={18} />
                <span>
                  <strong className="tp-text-body">회원</strong> · 동국대학교 한의과대학 또는 동
                  대학원 졸업자 중 본회의 목적과 설립 취지에 찬동하여 입회신청서를 제출하고 승인된
                  자
                </span>
              </li>
              <li className="flex gap-2">
                <CheckCircle2 className="tp-text-emphasis flex-shrink-0 mt-0.5" size={18} />
                <span>
                  <strong className="tp-text-body">권리회원</strong> · 회비·부담금을 정상 납부하여
                  회원의 권리가 유지되는 회원. 총회 의결권 · 임원 선거권 및 피선거권 · 사업 혜택을
                  행사할 수 있음
                </span>
              </li>
              <li className="flex gap-2">
                <CheckCircle2 className="tp-text-emphasis flex-shrink-0 mt-0.5" size={18} />
                <span>
                  <strong className="tp-text-body">명예회원</strong> · 회원 자격에 해당하지 않으나,
                  본회 발전에 현저한 공로가 있어 회장의 추천과 이사회의 승인을 받은 사람 (발언권
                  보유)
                </span>
              </li>
            </ul>
          </CardContent>
        </Card>

        <Card className="mb-8">
          <CardContent className="p-6 sm:p-8">
            <h2 className="public-card-title mb-4">회원의 의무 (회칙 제9조)</h2>
            <ul className="space-y-2 text-sm text-gray-700">
              {duties.map((d) => (
                <li key={d} className="flex gap-2">
                  <CheckCircle2 className="tp-text-emphasis flex-shrink-0 mt-0.5" size={16} />
                  <span>{d}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-gray-500 mt-4">
              회비 납부 방법과 권리회원 혜택은{" "}
              <Link href="/about/dues" className="tp-text-emphasis underline">
                회비 안내
              </Link>
              를, 전체 조항은{" "}
              <Link href="/about/bylaws" className="tp-text-emphasis underline">
                회칙
              </Link>
              을 참고해 주세요.
            </p>
          </CardContent>
        </Card>

        <h2 className="text-xl font-bold tp-text-body mb-4">가입 절차</h2>
        <ol className="space-y-4 mb-10">
          {steps.map((s, i) => (
            <li key={s.title} className="flex gap-4">
              <div className="w-9 h-9 rounded-full tp-bg-brand text-white font-bold flex items-center justify-center flex-shrink-0">
                {i + 1}
              </div>
              <div className="flex-1 pt-1">
                <div className="font-semibold tp-text-body">{s.title}</div>
                <div className="text-sm text-gray-600 mt-0.5">{s.desc}</div>
              </div>
            </li>
          ))}
        </ol>

        <div className="tp-bg-muted border rounded-lg p-6 text-center">
          <p className="text-gray-700 mb-4">지금 바로 카카오 로그인으로 가입을 시작해보세요.</p>
          <Button
            variant="community"
            size="lg"
            className="font-bold"
            onClick={() => {
              trackEvent("membership_join_started", { provider: "kakao" });
              setLoginOpen(true);
            }}
          >
            <LogIn size={18} className="mr-2" /> 카카오로 가입하기
          </Button>
        </div>
      </div>
      <LoginModal open={loginOpen} onOpenChange={setLoginOpen} returnTo="/" />
    </PublicLayout>
  );
}
