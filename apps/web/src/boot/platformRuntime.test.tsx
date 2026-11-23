// @vitest-environment jsdom
import type { ReactNode } from "react";
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RuntimeRegistryProvider, usePlatformRuntime } from "@sigla/runtime-registry";

import { bindPlatformRuntime, platformRuntime } from "./platformRuntime";

describe("壳平台运行时", () => {
  it("装配根绑定后 usePlatformRuntime 读到的就是壳持有的同一实例", () => {
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <RuntimeRegistryProvider create={() => [bindPlatformRuntime()]}>
        {children}
      </RuntimeRegistryProvider>
    );

    const { result } = renderHook(() => usePlatformRuntime(), { wrapper });

    expect(result.current.network).toBe(platformRuntime.network);
    expect(result.current.transactionExpiry).toBe(platformRuntime.transactionExpiry);
    expect(result.current.api).toBe(platformRuntime.api);
  });

  describe("网络实例（ADR-0323 §3：壳在此 new，web 持久化在 localStorage）", () => {
    afterEach(() => {
      localStorage.clear();
      vi.resetModules();
    });

    it("出生即读 localStorage 里持久化的网络", async () => {
      localStorage.setItem("sigla.network", "testnet");
      vi.resetModules();
      const fresh = await import("./platformRuntime");
      expect(fresh.platformRuntime.network.getCurrentNetwork()).toBe("testnet");
    });

    it("切网写回 localStorage（设置页切网后整页 reload 靠它恢复，ADR-0019）", async () => {
      vi.resetModules();
      const fresh = await import("./platformRuntime");
      fresh.platformRuntime.network.switchNetwork("testnet");
      expect(localStorage.getItem("sigla.network")).toBe("testnet");
    });
  });
});
