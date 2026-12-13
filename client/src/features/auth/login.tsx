import { useEffect } from "react";
import { useLocation } from "wouter";
import { useAuth } from "./hooks/use-auth";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { SiteLogo } from "@/components/site-brand";
import { SITE_NAME } from "@shared/site";
import { usePublicInfo } from "@/lib/use-public-info";
import { KAKAO_LOGIN_START } from "./lib/auth";

export default function Login() {
  const { info, loading } = usePublicInfo();
  const [, setLocation] = useLocation();
  const { user, isLoading } = useAuth();

  useEffect(() => {
    if (user) {
      setLocation("/");
    }
  }, [user, setLocation]);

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

              <Button asChild variant="kakao" className="w-full py-4 px-6 rounded-xl mb-3">
                <a href={KAKAO_LOGIN_START}>
                  <svg
                    aria-hidden="true"
                    className="w-5 h-5"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                  >
                    <path d="M12 3c5.799 0 10.5 3.664 10.5 8.185 0 4.52-4.701 8.184-10.5 8.184a13.5 13.5 0 0 1-1.658-.1L5.5 21l1.072-3.85a7.55 7.55 0 0 1-1.997-5.065C4.575 6.664 9.201 3 15 3z" />
                  </svg>
                  <span>카카오로 시작하기</span>
                </a>
              </Button>

              <p className="my-4 text-sm text-muted-foreground">
                가입 심사나 명부 정정이 필요하신가요?{" "}
                {info ? (
                  <a
                    className="underline underline-offset-2"
                    href={info.profile.contact.inquiryUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    사무국에 문의하기
                  </a>
                ) : (
                  <span role="status">
                    {loading ? "문의처 확인 중" : "문의처를 불러오지 못했습니다."}
                  </span>
                )}
              </p>

              <a
                href="/privacy"
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-gray-600 underline"
              >
                개인정보 처리방침
              </a>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
