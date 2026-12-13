import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { usePublicInfo } from "@/lib/use-public-info";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { useToast } from "@/hooks/use-toast";
import {
  readRegistrationDetails,
  RegistrationDetailsFields,
} from "../components/registration-details-fields";
import { useAuth } from "../hooks/use-auth";
import { consumeAuthReturnPath } from "../lib/return-path";

const applicationApi = "/api/auth/kakao/application";

export default function OnboardingApplication() {
  const { info, loading } = usePublicInfo();
  const [identity, setIdentity] = useState<{
    name: string;
    phoneNumber: string;
    needsDetails: boolean;
  }>();
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { setUser, clearRegistrationSuggestion } = useAuth();
  const [, navigate] = useLocation();
  const { toast } = useToast();

  useEffect(() => {
    const abort = new AbortController();
    fetch(applicationApi, { signal: abort.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("카카오 본인 확인을 다시 해 주세요.");
        setIdentity(await response.json());
      })
      .catch(() => {
        if (!abort.signal.aborted) setError("가입 화면을 열 수 없습니다. 다시 로그인해 주세요.");
      });
    return () => abort.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!identity || submitting) return;
    const details = identity.needsDetails
      ? readRegistrationDetails(new FormData(event.currentTarget))
      : undefined;
    setSubmitting(true);
    setError("");
    try {
      const result = await fetch(applicationApi, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ details }),
      });
      const data = await result.json();
      if (!result.ok) throw new Error(data.message || "가입 신청에 실패했습니다.");
      if (data.requiresApproval) {
        clearRegistrationSuggestion();
        toast({ title: data.message, description: data.description });
        navigate("/login");
      } else if (data.user) {
        setUser(data.user);
        clearRegistrationSuggestion();
        navigate(data.requiresMemberDetails ? "/onboarding/region" : consumeAuthReturnPath());
      } else throw new Error("가입 신청 결과를 확인할 수 없습니다. 다시 로그인해 주세요.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "가입 신청에 실패했습니다.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="member-screen screen-center px-4 py-8">
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle>동문회 가입</CardTitle>
          {identity && (
            <p className="text-sm text-muted-foreground">
              {identity.name} · {identity.phoneNumber}
            </p>
          )}
        </CardHeader>
        <CardContent>
          {error && (
            <p role="alert" className="mb-4 text-sm text-destructive">
              {error}{" "}
              <Link href="/login" className="underline">
                다시 로그인
              </Link>
            </p>
          )}
          {identity ? (
            <form className="space-y-6" onSubmit={submit}>
              {identity.needsDetails ? (
                <RegistrationDetailsFields />
              ) : (
                <p>
                  사무국에서 동문 명부를 확인합니다. 승인 후 생년월일과 현재 주소를 확인해 주세요.{" "}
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
              )}
              <Button className="w-full" type="submit" disabled={submitting}>
                {submitting ? "접수 중…" : "가입 신청"}
              </Button>
            </form>
          ) : (
            !error && <LoadingSpinner size="small" />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
