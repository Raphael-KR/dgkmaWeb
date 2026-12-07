import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { formatKoreanDate } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import {
  MEMBER_DETAILS_ENDPOINT,
  OWN_BIRTH_DATE_ENDPOINT,
  type OwnBirthDate,
  type OwnRegistration,
} from "@shared/contracts/member-registration";
import { useAuth } from "../hooks/use-auth";
import { KAKAO_LOGIN_START } from "../lib/auth";
import { readRegistrationDetails, RegistrationDetailsFields } from "./registration-details-fields";

export function MemberDetailsForm({ onSaved }: { onSaved: () => void }) {
  const { user, setUser, clearRegistrationSuggestion } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [registration, setRegistration] = useState<OwnRegistration>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    fetch(MEMBER_DETAILS_ENDPOINT, { signal: abort.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("회원 기본정보를 불러오지 못했습니다.");
        const data = await response.json();
        if (!abort.signal.aborted) setRegistration(data);
      })
      .catch(() => {
        if (!abort.signal.aborted)
          setError("회원 기본정보를 불러오지 못했습니다. 다시 로그인해 주세요.");
      });
    return () => abort.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || !registration?.hasCurrentTerms || saving) return;
    const details = readRegistrationDetails(new FormData(event.currentTarget));
    setSaving(true);
    setError("");
    try {
      const response = await fetch(MEMBER_DETAILS_ENDPOINT, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ details }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "회원 기본정보를 저장하지 못했습니다.");
      const birthDateQuery = { queryKey: [OWN_BIRTH_DATE_ENDPOINT] };
      await queryClient.cancelQueries(birthDateQuery);
      queryClient.setQueriesData<OwnBirthDate>(birthDateQuery, { birthDate: details.birthDate });
      if (result.activityRegion !== user.activityRegion)
        queryClient.removeQueries({ queryKey: ["/api/alumni"] });
      setUser({ ...user, activityRegion: result.activityRegion, needsMemberDetails: false });
      clearRegistrationSuggestion();
      toast({ title: "회원 기본정보를 저장했습니다." });
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "회원 기본정보를 저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {error && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {error}
        </p>
      )}
      {registration ? (
        registration.hasCurrentTerms ? (
          <form className="space-y-5" onSubmit={submit}>
            {registration.details && (
              <p className="text-sm text-muted-foreground">
                마지막 확인 {formatKoreanDate(registration.details.confirmedAt)}
              </p>
            )}
            <RegistrationDetailsFields details={registration.details} />
            <Button type="submit" disabled={saving}>
              {saving ? "저장 중…" : "확인하고 저장"}
            </Button>
          </form>
        ) : registration.termsAvailable ? (
          <a className="underline" href={KAKAO_LOGIN_START}>
            카카오에서 동의 항목 확인하기
          </a>
        ) : (
          <p>동문회 가입 동의 항목을 준비 중입니다.</p>
        )
      ) : (
        !error && <LoadingSpinner size="small" />
      )}
    </>
  );
}
