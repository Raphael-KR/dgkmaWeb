import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { formatKoreanDate } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import type { ClientUser } from "@shared/contracts";
import {
  MEMBER_DETAILS_ENDPOINT,
  OWN_BIRTH_DATE_ENDPOINT,
  type OwnBirthDate,
  type OwnRegistration,
} from "@shared/contracts/member-registration";
import { useAuth } from "../hooks/use-auth";
import { KAKAO_LOGIN_START } from "../lib/auth";
import {
  AffiliationField,
  readRegistrationDetails,
  RegistrationDetailsFields,
} from "./registration-details-fields";

export function MemberDetailsForm({
  onSaved,
  editProfile = false,
}: {
  onSaved: () => void;
  editProfile?: boolean;
}) {
  const { user, setUser, clearRegistrationSuggestion } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [registration, setRegistration] = useState<OwnRegistration | null>();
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
        if (!abort.signal.aborted) {
          setRegistration(null);
          setError("회원 기본정보를 불러오지 못했습니다. 다시 로그인해 주세요.");
        }
      });
    return () => abort.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || saving || registration === undefined) return;
    const form = new FormData(event.currentTarget);
    const details = readRegistrationDetails(form);
    const saved = registration?.details;
    const updateDetails =
      registration?.hasCurrentTerms &&
      (!editProfile ||
        details.birthDate !== saved?.birthDate ||
        details.residenceAddress !== saved?.residenceAddress);
    const affiliation = String(form.get("affiliation") ?? "").trim() || null;
    const profileChange =
      editProfile && affiliation !== user.affiliation ? { affiliation } : undefined;
    if (!updateDetails && !profileChange) {
      if (editProfile) onSaved();
      return;
    }
    setSaving(true);
    setError("");
    try {
      const response = await fetch(updateDetails ? MEMBER_DETAILS_ENDPOINT : "/api/users/me", {
        method: updateDetails ? "PUT" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          updateDetails
            ? {
                details,
                ...profileChange,
                ...(editProfile &&
                  saved && {
                    expected: {
                      birthDate: saved.birthDate,
                      residenceAddress: saved.residenceAddress,
                      ...(profileChange && { affiliation: user.affiliation }),
                    },
                  }),
              }
            : { ...profileChange, expectedAffiliation: user.affiliation },
        ),
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        throw new Error(failure?.message || "회원 정보를 저장하지 못했습니다.");
      }
      const result = await response.json();
      if (updateDetails) {
        const birthDateQuery = { queryKey: [OWN_BIRTH_DATE_ENDPOINT] };
        await queryClient.cancelQueries(birthDateQuery);
        queryClient.setQueriesData<OwnBirthDate>(birthDateQuery, { birthDate: details.birthDate });
        if (result.activityRegion !== user.activityRegion)
          queryClient.removeQueries({ queryKey: ["/api/alumni"] });
        setUser({
          ...user,
          ...profileChange,
          activityRegion: result.activityRegion,
          needsMemberDetails: false,
        });
        clearRegistrationSuggestion();
      } else {
        setUser(result.user as ClientUser);
      }
      if (profileChange)
        void queryClient.invalidateQueries({ queryKey: ["/api/membership/status"] });
      toast({ title: editProfile ? "계정 정보를 저장했습니다." : "회원 기본정보를 저장했습니다." });
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "회원 정보를 저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  }

  if (registration === undefined) return <LoadingSpinner size="small" />;
  return (
    <form className="space-y-5" onSubmit={submit}>
      {error && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {error}
        </p>
      )}
      <fieldset className="min-w-0 space-y-4" disabled={saving}>
        {registration?.hasCurrentTerms ? (
          <>
            {registration.details && (
              <p className="text-sm text-muted-foreground">
                마지막 확인 {formatKoreanDate(registration.details.confirmedAt)}
              </p>
            )}
            <RegistrationDetailsFields details={registration.details} />
          </>
        ) : registration?.termsAvailable ? (
          <a className="underline" href={KAKAO_LOGIN_START}>
            카카오에서 동의 항목 확인하기
          </a>
        ) : registration ? (
          <p>동문회 가입 동의 항목을 준비 중입니다.</p>
        ) : null}
        {editProfile && <AffiliationField value={user?.affiliation} />}
      </fieldset>
      {(registration?.hasCurrentTerms || editProfile) && (
        <Button
          type="submit"
          disabled={saving}
          data-testid={editProfile ? "button-save-profile" : undefined}
        >
          {saving ? "저장 중…" : editProfile ? "저장" : "확인하고 저장"}
        </Button>
      )}
    </form>
  );
}
