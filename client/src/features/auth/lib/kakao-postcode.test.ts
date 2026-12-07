import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { embedPostcode } from "./kakao-postcode";

// The two linked Korean addresses are the paired example in Kakao's Postcode guide.
const roadAddress = "경기 성남시 분당구 판교역로 166";
const jibunAddress = "경기 성남시 분당구 백현동 532";

function replaceGlobal(t: TestContext, key: "window" | "document", value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}

test("postcode honors the selected address type and ignores a closed search", async (t) => {
  type Selection = {
    userSelectedType: string;
    roadAddress: string;
    jibunAddress: string;
    address: string;
  };
  let complete: ((data: Selection) => void) | undefined;
  const container = { isConnected: true, replaceChildren() {} };
  const Postcode = class {
    constructor(options: { oncomplete: (data: Selection) => void }) {
      complete = options.oncomplete;
    }
    embed(element: HTMLElement) {
      assert.equal(element, container);
    }
  };
  replaceGlobal(t, "window", { kakao: { Postcode } });

  const received: string[] = [];
  await embedPostcode(container as unknown as HTMLElement, (address) => received.push(address));
  assert.ok(complete);
  complete({ userSelectedType: "R", roadAddress, jibunAddress, address: jibunAddress });
  complete({ userSelectedType: "J", roadAddress, jibunAddress, address: roadAddress });
  container.isConnected = false;
  complete({ userSelectedType: "R", roadAddress, jibunAddress, address: roadAddress });
  assert.deepEqual(received, [roadAddress, jibunAddress]);
});

test("a failed postcode download releases all callers and a later search can retry", async (t) => {
  type Script = { onload?: () => void; onerror?: () => void; remove(): void };
  const scripts: Script[] = [];
  const browser = { setTimeout, clearTimeout, kakao: {} };
  replaceGlobal(t, "window", browser);
  replaceGlobal(t, "document", {
    createElement: () => ({ remove() {} }),
    head: { appendChild: (script: Script) => scripts.push(script) },
  });
  const container = { isConnected: true, replaceChildren() {} } as unknown as HTMLElement;
  const open = () => embedPostcode(container, () => {});
  const failures = Promise.all([
    assert.rejects(open(), /주소 검색/),
    assert.rejects(open(), /주소 검색/),
  ]);
  assert.equal(scripts.length, 1);
  scripts[0].onerror?.();
  await failures;

  let embedded = false;
  const retry = open();
  assert.equal(scripts.length, 2);
  browser.kakao = {
    Postcode: class {
      embed() {
        embedded = true;
      }
    },
  };
  scripts[1].onload?.();
  await retry;
  assert.ok(embedded);
});
