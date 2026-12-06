import { useLocation } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MemberDetailsForm } from "../components/member-details-form";
import { consumeAuthReturnPath } from "../lib/return-path";
import { useAuth } from "../hooks/use-auth";
import { Button } from "@/components/ui/button";

export default function OnboardingRegion() {
  const [, navigate] = useLocation();
  const { user, logout } = useAuth();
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
          <MemberDetailsForm onSaved={() => navigate(consumeAuthReturnPath())} />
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
