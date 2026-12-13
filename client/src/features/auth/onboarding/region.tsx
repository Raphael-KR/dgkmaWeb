import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MemberDetailsForm } from "../components/member-details-form";
import { consumeAuthReturnPath } from "../lib/return-path";
import { useAuth } from "../hooks/use-auth";
import { Button } from "@/components/ui/button";

export default function OnboardingRegion() {
  const [, navigate] = useLocation();
  const { user, isLoading, logout } = useAuth();
  const [saved, setSaved] = useState(false);

  // 저장 직후 바로 이동하면 다음 화면의 AuthGate가 이전 회원 상태로 되돌려 보낼 수 있다.
  useEffect(() => {
    if (saved && !isLoading && user?.needsMemberDetails === false) {
      navigate(consumeAuthReturnPath(), { replace: true });
    }
  }, [saved, isLoading, user, navigate]);

  return (
    <div className="member-screen screen-center p-4">
      <Card className="w-full max-w-md shadow-sm">
        <CardHeader>
          <CardTitle>회원 기본정보 확인</CardTitle>
          {user && (
            <p className="text-sm text-muted-foreground">
              {user.name} · {user.phoneNumber}
            </p>
          )}
        </CardHeader>
        <CardContent>
          <MemberDetailsForm onSaved={() => setSaved(true)} />
          {user && (
            <Button type="button" variant="link" onClick={logout}>
              로그아웃
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
