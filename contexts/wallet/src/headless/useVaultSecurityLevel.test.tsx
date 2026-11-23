// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { createFakeKeyVault } from "../testing";
import { useVaultSecurityLevel } from "./useVaultSecurityLevel";

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function QueryWrapper({ children }: PropsWithChildren) {
    return createElement(QueryClientProvider, { client }, children);
  };
}

describe("useVaultSecurityLevel", () => {
  it.each(["strongBox", "tee", "software", "softwareRefused"] as const)(
    "读出金库报的级别：%s",
    async (level) => {
      const vault = createFakeKeyVault({ securityLevel: level });
      const { result } = renderHook(() => useVaultSecurityLevel(vault), { wrapper: wrapper() });
      await waitFor(() => expect(result.current.data).toBe(level));
    },
  );

  it("同一进程只问一次金库（设备属性不变）", async () => {
    const vault = createFakeKeyVault();
    const Wrapper = wrapper();
    const first = renderHook(() => useVaultSecurityLevel(vault), { wrapper: Wrapper });
    await waitFor(() => expect(first.result.current.data).toBe("tee"));
    const second = renderHook(() => useVaultSecurityLevel(vault), { wrapper: Wrapper });
    expect(second.result.current.data).toBe("tee");
    expect(vault.callsOf("securityLevel")).toHaveLength(1);
  });
});
