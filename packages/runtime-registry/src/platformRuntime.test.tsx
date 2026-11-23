import type { ReactNode } from "react";
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import {
  bindRuntime,
  platformRuntimeSlot,
  RuntimeRegistryProvider,
  useCurrentNetwork,
  usePlatformRuntime,
} from "./index";

describe("platformRuntimeSlot", () => {
  it("未绑定时 usePlatformRuntime 抛 registry 的「未注入」错误", () => {
    expect(() => renderHook(() => usePlatformRuntime())).toThrow(/runtime "platform" 未注入/);
  });

  it("壳绑定后读到同一个实例", () => {
    const platform = createTestPlatformRuntime();
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <RuntimeRegistryProvider create={() => [bindRuntime(platformRuntimeSlot, platform)]}>
        {children}
      </RuntimeRegistryProvider>
    );

    const { result } = renderHook(() => usePlatformRuntime(), { wrapper });

    expect(result.current).toBe(platform);
  });
});

describe("useCurrentNetwork", () => {
  it("读绑定运行时的当前网络（= usePlatformRuntime().network.getCurrentNetwork()）", () => {
    const platform = createTestPlatformRuntime();
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <RuntimeRegistryProvider create={() => [bindRuntime(platformRuntimeSlot, platform)]}>
        {children}
      </RuntimeRegistryProvider>
    );

    const { result } = renderHook(() => useCurrentNetwork(), { wrapper });

    expect(result.current).toBe("testnet");
  });

  it("未绑定时同样抛「未注入」", () => {
    expect(() => renderHook(() => useCurrentNetwork())).toThrow(/runtime "platform" 未注入/);
  });
});
