import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const bankOrigin = 'https://kiup.ibk.co.kr';
const inquiryPath = '/uib/jsp/guest/qcs/qcs10/qcs1010/PQCS101000_i.jsp';

export const inquiryUrl = bankOrigin + inquiryPath;

// A background Ego tab may report a viewport smaller than the bank keypad.
// CDP device metrics apply to the current browser round only.
export async function ensureInquiryViewport(page) {
  if (page.openedBy !== 'agent' || await page.url() !== inquiryUrl) return;
  const small = await page.evaluate(() => innerWidth < 800 || innerHeight < 900);
  if (small) await page.cdp('Emulation.setDeviceMetricsOverride',
    {width:1200,height:1100,deviceScaleFactor:1,mobile:false});
}

export function readAccountDetails() {
  const settings = parseEnv(readFileSync(new URL('../.env.local', import.meta.url), 'utf8'));
  const accountNumber = settings.IBK_ACCOUNT_NUMBER;
  const businessNumberLast7 = settings.IBK_BUSINESS_NUMBER_LAST7;

  if (!/^[0-9]{14}$/.test(accountNumber) || !/^[0-9]{7}$/.test(businessNumberLast7)) {
    throw new Error('빠른조회 고정값 형식을 확인하세요. 일반회계 계좌번호는 14자리, 사업자번호 끝자리는 7자리입니다.');
  }
  return { accountNumber, businessNumberLast7 };
}

// keyCenters contains all ten visible buttons in numeric order, in viewport CSS pixels.
export async function enterAccountPassword(page, keyCenters) {
  await ensureInquiryViewport(page);
  const { accountNumber } = readAccountDetails();
  const keypad = await page.evaluate(({ origin, path, account }) => {
    if (location.origin !== origin || location.pathname !== path) return null;
    const accountInput = document.getElementById('in_cus_acn');
    const passwordInput = document.getElementById('acnt_pwd');
    const image = document.querySelector('#acnt_pwd_layout img[id="imgSingle"]');
    const businessNumberReady = document.getElementById('rnno')?.value.length === 7;
    if (accountInput?.value.replace(/[^0-9]/g, '') !== account || passwordInput?.value !== '' || !image) return null;
    const { left, right, top, bottom } = image.getBoundingClientRect();
    if (right <= left || bottom <= top || getComputedStyle(image).visibility !== 'visible') return null;
    return { left, right, top, bottom, businessNumberReady };
  }, { origin: bankOrigin, path: inquiryPath, account: accountNumber });
  if (!keypad) {
    throw new Error('일반회계 계좌의 기업은행 빠른조회 화면에서 비밀번호 칸을 비우고 키패드를 열어 주세요.');
  }
  if (!keypad.businessNumberReady) {
    throw new Error('사업자번호 7자리를 먼저 입력한 뒤 계좌비밀번호 키패드를 열어 주세요.');
  }

  if (!Array.isArray(keyCenters) || keyCenters.length !== 10) {
    throw new Error('현재 화면에서 숫자 0부터 9까지의 버튼 중심을 확인하세요.');
  }
  const seen = new Set();
  for (const point of keyCenters) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        point.x <= keypad.left || point.x >= keypad.right || point.y <= keypad.top || point.y >= keypad.bottom) {
      throw new Error('버튼 중심이 현재 비밀번호 키패드 영역과 일치하지 않습니다.');
    }
    seen.add([point.x, point.y].join(','));
  }
  if (seen.size !== 10) throw new Error('같은 버튼 위치가 두 번 지정되었습니다.');

  let output, failureStatus;
  try {
    output = execFileSync('/usr/bin/security', [
      'find-generic-password', '-s', 'dgkma-ibk-quick-inquiry', '-a', 'general-ledger', '-w',
    ], { stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (error) {
    // The raw subprocess error can include stdout. Retain only its OS status.
    failureStatus = error.status ?? error.code ?? '미확인';
  }
  if (!output) throw new Error('일반회계 키체인 항목에 접근하지 못했습니다. OS 상태 ' +
    failureStatus, {cause:{status:failureStatus}});

  try {
    let end = output.length;
    if (output[end - 1] === 10) end -= 1;
    if (output[end - 1] === 13) end -= 1;
    const digits = output.subarray(0, end);
    if (digits.length !== 4 || digits.some(byte => byte < 48 || byte > 57)) {
      throw new Error('키체인에 저장된 값이 계좌비밀번호 4자리 형식과 일치하지 않습니다.');
    }
    for (const [index, byte] of digits.entries()) {
      const { x, y } = keyCenters[byte - 48];
      try {
        await page.mouse.click(x, y, { label: '은행 가상키보드 입력' });
        await page.waitForFunction(length => document.getElementById('acnt_pwd')?.value.length === length,
          index + 1, { timeout: 3000 });
      } catch {
        throw new Error('은행 키패드의 입력 길이를 확인하지 못했습니다. 조회를 제출하기 전에 입력란을 확인하세요.');
      }
    }
  } finally {
    output.fill(0);
  }
}

// keyCenters contains the current visible keypad's ten buttons in numeric order.
export async function enterBusinessNumber(page, keyCenters) {
  await ensureInquiryViewport(page);
  const { accountNumber, businessNumberLast7 } = readAccountDetails();
  const keypad = await page.evaluate(({ origin, path, account }) => {
    if (location.origin !== origin || location.pathname !== path) return null;
    const accountInput = document.getElementById('in_cus_acn');
    const input = document.getElementById('rnno');
    const image = document.querySelector('#rnno_layout img[id="imgSingle"]');
    if (accountInput?.value.replace(/[^0-9]/g, '') !== account || input?.value !== '' || !image) return null;
    const { left, right, top, bottom } = image.getBoundingClientRect();
    if (right <= left || bottom <= top || getComputedStyle(image).visibility !== 'visible') return null;
    return { left, right, top, bottom };
  }, { origin: bankOrigin, path: inquiryPath, account: accountNumber });
  if (!keypad) throw new Error('일반회계 계좌의 기업은행 빠른조회 화면에서 사업자번호 칸을 비우고 키패드를 열어 주세요.');
  if (!Array.isArray(keyCenters) || keyCenters.length !== 10) throw new Error('현재 화면의 숫자 0부터 9까지의 버튼 중심을 확인하세요.');
  const seen = new Set();
  for (const point of keyCenters) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        point.x <= keypad.left || point.x >= keypad.right || point.y <= keypad.top || point.y >= keypad.bottom) {
      throw new Error('버튼 중심이 현재 사업자번호 키패드 영역과 일치하지 않습니다.');
    }
    seen.add([point.x, point.y].join(','));
  }
  if (seen.size !== 10) throw new Error('같은 버튼 위치가 두 번 지정되었습니다.');

  const digits = Buffer.from(businessNumberLast7, 'ascii');
  if (digits.length !== 7 || digits.some(byte => byte < 48 || byte > 57)) {
    digits.fill(0);
    throw new Error('사업자번호 뒷자리 설정 형식이 잘못되었습니다.');
  }
  try {
    for (const [index, byte] of digits.entries()) {
      const { x, y } = keyCenters[byte - 48];
      try {
        await page.mouse.click(x, y, { label: '은행 가상키보드 입력' });
        await page.waitForFunction(length => document.getElementById('rnno')?.value.length === length,
          index + 1, { timeout: 3000 });
      } catch {
        throw new Error('사업자번호 키패드 입력 길이를 확인하지 못했습니다. 조회를 제출하기 전에 입력란을 확인하세요.');
      }
    }
  } finally {
    digits.fill(0);
  }
}
