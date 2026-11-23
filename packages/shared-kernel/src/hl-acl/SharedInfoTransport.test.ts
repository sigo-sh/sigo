import type { HttpTransport } from "@nktkas/hyperliquid";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resetSharedInfoTransportForTests, SharedInfoTransport } from "./SharedInfoTransport";

/**
 * 装成 Hermes / RN：
 * - 全局没有 `DOMException`（Hermes 不提供，RN 也不补）。
 * - `AbortSignal` 由 `abort-controller@3` 提供，**没有 `reason`**（停在 2019 版 spec）。
 */
function withoutDOMException<T>(run: () => T): T {
  const original = Reflect.get(globalThis, "DOMException") as unknown;
  Reflect.deleteProperty(globalThis, "DOMException");
  try {
    return run();
  } finally {
    Reflect.defineProperty(globalThis, "DOMException", {
      configurable: true,
      writable: true,
      value: original,
    });
  }
}

/** `abort-controller@3`（RN 内置的那个）的最小等价物：有 aborted / 事件，无 reason。 */
function createLegacyAbortController(): { abort: () => void; signal: AbortSignal } {
  const listeners = new Set<() => void>();
  const signal = {
    aborted: false,
    addEventListener(_type: string, listener: () => void) {
      listeners.add(listener);
    },
    removeEventListener(_type: string, listener: () => void) {
      listeners.delete(listener);
    },
  };
  return {
    signal: signal as unknown as AbortSignal,
    abort() {
      if (signal.aborted) return;
      signal.aborted = true;
      for (const listener of [...listeners]) listener();
    },
  };
}

function stubTransport(): HttpTransport {
  return {
    isTestnet: true,
    apiUrl: "https://api.hyperliquid-testnet.xyz",
    // 请求永不 settle：本组用例只关心撤销路径。
    request: () => new Promise(() => undefined),
  } as unknown as HttpTransport;
}

afterEach(() => {
  resetSharedInfoTransportForTests();
});

describe("SharedInfoTransport 在 Hermes 运行时（无 DOMException / signal 无 reason）", () => {
  it("撤销观察者时以 AbortError 拒绝，而不是抛 ReferenceError", async () => {
    const transport = new SharedInfoTransport(stubTransport());
    const controller = createLegacyAbortController();
    const pending = transport.request("info", { type: "meta" }, controller.signal);

    const error = await withoutDOMException(async () => {
      controller.abort();
      return await pending.then(
        () => null,
        (reason: unknown) => reason,
      );
    });

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe("AbortError");
  });

  it("signal 已 abort 时同步拒绝路径同样不抛 ReferenceError", async () => {
    const transport = new SharedInfoTransport(stubTransport());
    const controller = createLegacyAbortController();
    controller.abort();

    const error = await withoutDOMException(async () =>
      transport.request("info", { type: "meta" }, controller.signal).then(
        () => null,
        (reason: unknown) => reason,
      ),
    );

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe("AbortError");
  });
});

it("userFillsByTime 不复用刚才成功响应，新成交失效后立即读到服务端新聚合态", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce([{ px: "2602.553" }])
    .mockResolvedValueOnce([{ px: "2613.0772" }]);
  const transport = new SharedInfoTransport({
    ...stubTransport(),
    request,
  } as unknown as HttpTransport);
  const payload = {
    type: "userFillsByTime",
    user: "0xabc",
    startTime: 1,
    endTime: 2,
    aggregateByTime: true,
  };
  expect(await transport.request("info", payload)).toEqual([{ px: "2602.553" }]);
  expect(await transport.request("info", payload)).toEqual([{ px: "2613.0772" }]);
  expect(request).toHaveBeenCalledTimes(2);
});
