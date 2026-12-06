interface PostcodeResult {
  userSelectedType: "R" | "J";
  roadAddress: string;
  jibunAddress: string;
  address: string;
}

type Postcode = new (options: {
  width: string;
  height: string;
  oncomplete: (result: PostcodeResult) => void;
}) => { embed: (container: HTMLElement) => void };

function postcodeService() {
  return (window as Window & { kakao?: { Postcode?: Postcode } }).kakao?.Postcode;
}

let pending: Promise<Postcode> | undefined;

function loadPostcode(): Promise<Postcode> {
  const ready = postcodeService();
  if (ready) return Promise.resolve(ready);
  if (pending) return pending;

  pending = new Promise<Postcode>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js";
    script.async = true;
    script.referrerPolicy = "strict-origin-when-cross-origin";
    function finish() {
      window.clearTimeout(timeout);
      script.onload = script.onerror = null;
      const api = postcodeService();
      if (api) resolve(api);
      else {
        script.remove();
        reject(new Error("주소 검색을 불러오지 못했습니다."));
      }
    }
    const timeout = window.setTimeout(finish, 10000);
    script.onload = script.onerror = finish;
    document.head.appendChild(script);
  }).finally(() => {
    pending = undefined;
  });
  return pending;
}

export async function embedPostcode(container: HTMLElement, select: (address: string) => void) {
  const Postcode = await loadPostcode();
  if (!container.isConnected) return;
  container.replaceChildren();
  new Postcode({
    width: "100%",
    height: "100%",
    oncomplete(result) {
      if (!container.isConnected) return;
      const selected = result.userSelectedType === "J" ? result.jibunAddress : result.roadAddress;
      select((selected || result.address || "").trim());
    },
  }).embed(container);
}
