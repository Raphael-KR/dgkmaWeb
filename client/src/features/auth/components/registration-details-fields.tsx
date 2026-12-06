import { useId } from "react";
import { Input } from "@/components/ui/input";
import type { OwnRegistration } from "@shared/contracts/member-registration";
import { koreaCalendarDay } from "@shared/domain/korea-date";
import { useAuth } from "../hooks/use-auth";
import { ResidenceAddressField } from "./residence-address-field";

export function readRegistrationDetails(form: FormData) {
  return {
    birthDate: String(form.get("birthDate") ?? ""),
    residenceAddress: String(form.get("residenceAddress") ?? "").trim(),
  };
}

export function RegistrationDetailsFields({ details }: { details?: OwnRegistration["details"] }) {
  const id = useId();
  const { registrationSuggestion } = useAuth();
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
      <ResidenceAddressField initialAddress={details?.residenceAddress} />
    </fieldset>
  );
}
