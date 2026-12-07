const provinceAliases = {
  서울특별시: ["서울", "서울시"],
  부산광역시: ["부산", "부산시"],
  대구광역시: ["대구", "대구시"],
  인천광역시: ["인천", "인천시"],
  광주광역시: ["광주"],
  대전광역시: ["대전", "대전시"],
  울산광역시: ["울산", "울산시"],
  세종특별자치시: ["세종", "세종시"],
  경기도: ["경기"],
  강원특별자치도: ["강원", "강원도"],
  충청북도: ["충북"],
  충청남도: ["충남"],
  전북특별자치도: ["전북", "전라북도"],
  전라남도: ["전남"],
  경상북도: ["경북"],
  경상남도: ["경남"],
  제주특별자치도: ["제주", "제주도"],
} satisfies Record<
  Exclude<(typeof import("../contracts").REGION_OPTIONS)[number], "해외">,
  string[]
>;

type Province = keyof typeof provinceAliases;
const provinceNames = new Map<string, Province>();
for (const province of Object.keys(provinceAliases) as Province[]) {
  for (const name of [province, ...provinceAliases[province]]) provinceNames.set(name, province);
}

// ISO 3166-1 country codes. Use the same country names in Node and the browser.
const countryCodes = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR " +
  "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP " +
  "KE KG KH KI KM KN KP KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ " +
  "NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ " +
  "TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW"
).split(" ");
const foreignNames = new Set(["usa", "uk", "united states of america", "대만", "터키"]);
for (const language of ["ko", "en"]) {
  const names = new Intl.DisplayNames([language], { type: "region" });
  for (const code of countryCodes) {
    foreignNames.add(code.toLowerCase());
    const name = names.of(code);
    if (name) foreignNames.add(name.toLowerCase());
  }
}

export function regionFromResidenceAddress(address: string): Province | "해외" | null {
  const normalized = address
    .normalize("NFC")
    .trim()
    .replace(/[,，]+/g, " ")
    .replace(/\s+/g, " ");
  const domestic = normalized
    .replace(/^(대한민국|한국|republic of korea|south korea|kr)\s+/i, "")
    .replace(/^(?:\(\d{5}\)|\d{5})\s+/, "");
  const [first, ...detail] = domestic.split(" ");
  const province = provinceNames.get(first);
  if (province) return detail.length ? province : null;
  const words = normalized.toLowerCase().split(" ");
  // A country name on its own is not an address.
  if (foreignNames.has(words.join(" "))) return null;
  for (let end = 1; end < words.length; end++) {
    if (foreignNames.has(words.slice(0, end).join(" "))) return "해외";
  }
  return null;
}

export const MAX_RESIDENCE_ADDRESS_LENGTH = 300;

export const residenceAddressHint =
  "국내는 시·도부터, 해외는 국가명부터 상세 주소까지 입력해 주세요.";
