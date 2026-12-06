export function SignupConsentLinks() {
  return (
    <p className="text-center text-xs leading-relaxed text-gray-500">
      <a
        href="/about/bylaws"
        target="_blank"
        rel="noopener noreferrer"
        className="underline"
        data-testid="link-bylaws"
      >
        동문회 회칙 동의
      </a>
      {" · "}
      <a
        href="/privacy"
        target="_blank"
        rel="noopener noreferrer"
        className="underline"
        data-testid="link-privacy"
      >
        개인정보 처리방침
      </a>
    </p>
  );
}
