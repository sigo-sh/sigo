import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  RuntimeRegistryProvider,
  usePlatformRuntime,
  type PlatformRuntime,
} from "@sigla/runtime-registry";

import { bindPlatformRuntime, platformRuntime } from "./platformRuntime";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("壳平台运行时", () => {
  it("装配根绑定后 usePlatformRuntime 读到的就是壳持有的同一实例", async () => {
    let read: PlatformRuntime | undefined;
    function Probe() {
      read = usePlatformRuntime();
      return null;
    }
    const renderer = createRoot();

    await act(async () =>
      renderer.render(
        createElement(
          RuntimeRegistryProvider,
          { create: () => [bindPlatformRuntime()] },
          createElement(Probe),
        ),
      ),
    );

    expect(read?.network).toBe(platformRuntime.network);
    expect(read?.transactionExpiry).toBe(platformRuntime.transactionExpiry);
    expect(read?.api).toBe(platformRuntime.api);
    await act(async () => renderer.unmount());
  });

  describe("网络实例（ADR-0303：一个网一个 App，由构建期 env 定）", () => {
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.resetModules();
    });

    it.each(["testnet", "mainnet"] as const)(
      "EXPO_PUBLIC_HL_NETWORK=%s ⇒ 实例出生即是该网",
      async (net) => {
        vi.stubEnv("EXPO_PUBLIC_HL_NETWORK", net);
        vi.resetModules();
        const fresh = await import("./platformRuntime");
        expect(fresh.platformRuntime.network.getCurrentNetwork()).toBe(net);
      },
    );

    it.each([
      ["非法", "devnet"],
      ["未配", undefined],
    ] as const)("env %s ⇒ 模块求值即抛（fail-fast，不回落任何网）", async (_case, raw) => {
      vi.stubEnv("EXPO_PUBLIC_HL_NETWORK", raw);
      vi.resetModules();
      await expect(import("./platformRuntime")).rejects.toThrow(/EXPO_PUBLIC_HL_NETWORK/);
    });
  });
});
