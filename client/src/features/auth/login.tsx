import { useEffect } from "react";
import { useLocation } from "wouter";
import { useAuth } from "./hooks/use-auth";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { SiteLogo } from "@/components/site-brand";
import { SITE_NAME } from "@shared/site";
import { SignupConsentLinks } from "./components/signup-consent-links";
import { kakaoLogin } from "./lib/auth";

export default function Login() {
  const [, setLocation] = useLocation();
  const { user, isLoading } = useAuth();

  useEffect(() => {
    if (user) {
      setLocation("/");
    }
  }, [user, setLocation]);

  // 서버의 카카오 OAuth 시작 경로로 이동하므로 브라우저 SDK 초기화는 필요 없다.
  const handleKakaoLogin = () => {
    kakaoLogin();
  };

  if (isLoading) {
    return (
      <div className="member-screen screen-center">
        <LoadingSpinner size="large" />
      </div>
    );
  }

  return (
    <div className="member-screen p-4">
      <div className="max-w-md mx-auto pt-20">
        <Card className="shadow-sm">
          <CardContent className="p-6">
            <div className="text-center">
              <SiteLogo size="auth" className="mx-auto mb-4" />
              <h2 className="text-xl font-bold text-foreground mb-2">
                {SITE_NAME}에 오신 것을 환영합니다
              </h2>
              <p className="text-gray-600 mb-6 leading-relaxed">
                동문 여러분과의 소통과 네트워킹을 위한 통합 플랫폼입니다.
              </p>

              <Button
                variant="kakao"
                className="w-full py-4 px-6 rounded-xl mb-3"
                onClick={handleKakaoLogin}
                disabled={isLoading}
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 3c5.799 0 10.5 3.664 10.5 8.185 0 4.52-4.701 8.184-10.5 8.184a13.5 13.5 0 0 1-1.658-.1L5.5 21l1.072-3.85a7.55 7.55 0 0 1-1.997-5.065C4.575 6.664 9.201 3 15 3z" />
                </svg>
                <span>카카오로 시작하기</span>
              </Button>

              <div
                aria-label="카카오 로그인 개인정보 안내"
                className="text-sm text-gray-600 leading-relaxed mb-4 text-left"
              >
                <p>
                  <strong>필수</strong> 이름, 이메일, 휴대전화번호, 출생연도, 생일
                </p>
                <p>
                  <strong>선택</strong> 프로필 사진
                </p>
                <p>
                  카카오에서 동문회 회칙과 회원 개인정보 수집·이용에 동의한 뒤, 홈페이지에서 양력
                  생년월일과 현재 주소를 확인합니다. 확인한 주소로 지부가 정해집니다.
                </p>
              </div>

              <SignupConsentLinks />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
