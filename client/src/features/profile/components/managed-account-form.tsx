import { useState, type FormEvent } from "react";
import { correctionReasonSchema, type ManagedAccount } from "@shared/contracts/account-management";
import {
  AffiliationField,
  readRegistrationDetails,
  RegistrationDetailsFields,
} from "@/features/auth/components/registration-details-fields";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

export function ManagedAccountForm({
  endpoint,
  target,
  onSaved,
}: {
  endpoint: string;
  target: ManagedAccount;
  onSaved: () => void;
}) {
  const { toast } = useToast();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Keep the values shown when this editor was opened even if a background read finishes.
  const [original] = useState(target);
  const { birthDate, residenceAddress, account } = original;
  const details = birthDate && residenceAddress ? { birthDate, residenceAddress } : null;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = new FormData(event.currentTarget);
    const input = readRegistrationDetails(form);
    const affiliation = String(form.get("affiliation") ?? "").trim() || null;
    const changes = {
      ...(details &&
        input.birthDate !== birthDate && { birthDate: { from: birthDate, to: input.birthDate } }),
      ...(details &&
        input.residenceAddress !== residenceAddress && {
          residenceAddress: { from: residenceAddress, to: input.residenceAddress },
        }),
      ...(affiliation !== account.affiliation && {
        affiliation: { from: account.affiliation, to: affiliation },
      }),
    };
    if (!Object.keys(changes).length) {
      onSaved();
      return;
    }
    const reason = correctionReasonSchema.safeParse(form.get("reason"));
    if (!reason.success) {
      setError("정정 사유를 한 줄로 1~200자 입력해 주세요.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...changes, reason: reason.data }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.message || "계정 정보를 저장하지 못했습니다.");
      }
      toast({ title: "계정 정보를 저장했습니다." });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "계정 정보를 저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  }
  if (!original.hasAccount)
    return <p className="text-sm text-muted-foreground">홈페이지 가입 계정이 없습니다.</p>;
  return (
    <form onSubmit={submit} className="space-y-4">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <fieldset disabled={saving} className="min-w-0 space-y-4">
        {details ? (
          <RegistrationDetailsFields details={details} suggestFromKakao={false} />
        ) : (
          <p className="text-sm text-muted-foreground">
            회원의 생년월일·주소 확인을 기다리고 있습니다.
          </p>
        )}
        <AffiliationField value={account.affiliation} />
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">정정 사유 (필수)</span>
          <Input
            name="reason"
            required
            autoComplete="off"
            placeholder="예시 · 본인 요청으로 정정"
            aria-describedby="correction-reason-help"
          />
        </label>
        <p id="correction-reason-help" className="text-xs text-muted-foreground">
          한 줄로 200자까지 입력하세요. 관리자만 열람하며 영구 보관합니다. 변경 전후 값이나 개인
          연락처는 적지 마세요.
        </p>
      </fieldset>
      <Button type="submit" disabled={saving}>
        {saving ? "저장 중…" : "저장"}
      </Button>
    </form>
  );
}
