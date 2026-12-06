import { useEffect, useId, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import type { OwnRegistration } from "@shared/contracts/member-registration";
import { regionFromResidenceAddress, residenceAddressHint } from "@shared/domain/residence-address";
import { koreaCalendarDay } from "@shared/domain/korea-date";
import { useAuth } from "../hooks/use-auth";

export function readRegistrationDetails(form: FormData) {
  return {
    birthDate: String(form.get("birthDate") ?? ""),
    residenceAddress: String(form.get("residenceAddress") ?? "").trim(),
  };
}

export function RegistrationDetailsFields({ details }: { details?: OwnRegistration["details"] }) {
  const id = useId();
  const { registrationSuggestion } = useAuth();
  const [address, setAddress] = useState(
    details?.residenceAddress ?? registrationSuggestion?.suggestedAddress ?? "",
  );
  const branch = regionFromResidenceAddress(address);
  const addressInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    addressInput.current?.setCustomValidity(address && !branch ? residenceAddressHint : "");
  }, [address, branch]);
  return (
    <fieldset className="space-y-4">
      <legend className="sr-only">회원 기본정보</legend>
      <div className="space-y-1.5">
        <label className="text-sm font-medium" htmlFor={id + "-birth"}>
          생년월일 (양력)
        </label>
        <Input
          id={id + "-birth"}
          name="birthDate"
          type="date"
          min="0001-01-01"
          max={koreaCalendarDay()}
          defaultValue={details?.birthDate ?? registrationSuggestion?.suggestedBirthDate}
          autoComplete="bday"
          required
        />
      </div>
      <div className="space-y-1.5">
        <label className="text-sm font-medium" htmlFor={id + "-address"}>
          현재 주소
        </label>
        <Input
          ref={addressInput}
          id={id + "-address"}
          name="residenceAddress"
          value={address}
          onChange={(event) => setAddress(event.currentTarget.value)}
          aria-describedby={id + "-address-guide"}
          autoComplete="street-address"
          minLength={3}
          maxLength={300}
          required
        />
        <p id={id + "-address-guide"} className="text-sm text-muted-foreground">
          {!details && registrationSuggestion?.suggestedAddress
            ? "카카오 기본 배송지입니다. 현재 주소를 확인하거나 수정해 주세요."
            : residenceAddressHint}
        </p>
        <p aria-live="polite" className="text-sm">
          {branch ? "소속 지부 · " + branch : null}
        </p>
      </div>
    </fieldset>
  );
}
