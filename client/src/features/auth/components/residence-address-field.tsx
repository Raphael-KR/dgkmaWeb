import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  MAX_RESIDENCE_ADDRESS_LENGTH,
  regionFromResidenceAddress,
  residenceAddressHint,
} from "@shared/domain/residence-address";
import { embedPostcode } from "../lib/kakao-postcode";

function fullAddress(base: string, entry: string) {
  return base ? [base, entry.trim()].filter(Boolean).join(" ") : entry;
}

export function ResidenceAddressField({ initialAddress = "" }: { initialAddress?: string }) {
  const id = useId();
  const [parts, setParts] = useState({ base: "", entry: initialAddress });
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchError, setSearchError] = useState("");
  const searchHost = useRef<HTMLDivElement>(null);
  const entry = useRef<HTMLInputElement>(null);
  const address = fullAddress(parts.base, parts.entry);
  const branch = regionFromResidenceAddress(address);

  useEffect(() => {
    entry.current?.setCustomValidity(address && !branch ? residenceAddressHint : "");
  }, [address, branch]);

  useEffect(() => {
    if (!searchOpen || !searchHost.current) return;
    const container = document.createElement("div");
    container.className = "h-full";
    container.textContent = "주소 검색을 불러오는 중입니다…";
    searchHost.current.append(container);
    function finish() {
      setSearchOpen(false);
      requestAnimationFrame(() => entry.current?.focus());
    }
    function fallBackToManualEntry() {
      setSearchError("주소 검색을 사용할 수 없습니다. 현재 주소를 직접 입력해 주세요.");
      setParts(({ base, entry }) => ({ base: "", entry: fullAddress(base, entry) }));
      finish();
    }
    embedPostcode(container, (base) => {
      if (!regionFromResidenceAddress(base) || base.length > MAX_RESIDENCE_ADDRESS_LENGTH) {
        fallBackToManualEntry();
        return;
      }
      setParts((previous) => {
        const current = fullAddress(previous.base, previous.entry).trim();
        const entry = current.startsWith(base + " ") ? current.slice(base.length + 1) : "";
        return { base, entry };
      });
      finish();
    }).catch(() => {
      if (container.isConnected) fallBackToManualEntry();
    });
    return () => container.remove();
  }, [searchOpen]);

  function enterManually() {
    setParts({ base: "", entry: address });
    setSearchOpen(false);
    requestAnimationFrame(() => entry.current?.focus());
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-sm font-medium" htmlFor={id + (parts.base ? "-base" : "-entry")}>
          현재 주소
        </label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={searchOpen}
          aria-controls={searchOpen ? id + "-search" : undefined}
          onClick={() => {
            setSearchError("");
            setSearchOpen(!searchOpen);
          }}
        >
          {searchOpen ? "검색 닫기" : "국내 주소 검색"}
        </Button>
      </div>
      {searchOpen && (
        <div
          id={id + "-search"}
          role="region"
          aria-label="카카오 우편번호 검색"
          className="h-80 w-full rounded-md border"
          ref={searchHost}
        />
      )}
      {searchError && (
        <p role="status" className="text-sm text-muted-foreground">
          {searchError}
        </p>
      )}
      {parts.base && (
        <>
          <Input id={id + "-base"} value={parts.base} readOnly />
          <input type="hidden" name="residenceAddress" value={address} />
          <div className="flex items-center justify-between gap-2">
            <label className="text-sm font-medium" htmlFor={id + "-entry"}>
              상세주소
            </label>
            <Button type="button" variant="link" size="sm" onClick={enterManually}>
              전체 주소 직접 입력
            </Button>
          </div>
        </>
      )}
      <Input
        ref={entry}
        id={id + "-entry"}
        name={parts.base ? "addressDetail" : "residenceAddress"}
        value={parts.entry}
        onChange={(event) => setParts({ ...parts, entry: event.currentTarget.value })}
        autoComplete={parts.base ? "address-line2" : "street-address"}
        placeholder={parts.base ? "동·호수 등 (해당하는 경우)" : "전체 주소 직접 입력"}
        aria-describedby={parts.base ? undefined : id + "-hint"}
        minLength={parts.base ? undefined : 3}
        maxLength={
          parts.base
            ? Math.max(0, MAX_RESIDENCE_ADDRESS_LENGTH - parts.base.length - 1)
            : MAX_RESIDENCE_ADDRESS_LENGTH
        }
        required={!parts.base}
      />
      {!parts.base && (
        <p id={id + "-hint"} className="text-sm text-muted-foreground">
          {residenceAddressHint}
        </p>
      )}
      <p aria-live="polite" className="text-sm">
        {branch && "소속 지부 · " + branch}
      </p>
    </div>
  );
}
