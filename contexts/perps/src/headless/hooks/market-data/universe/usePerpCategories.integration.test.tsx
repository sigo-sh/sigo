// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { usePerpCategories } from "./usePerpCategories";

const getPerpCategories = vi.fn();

vi.mock("../../../providers/perpsRuntimeSlot", () => ({
  usePerpsRuntime: () => ({ info: { getPerpCategories }, network: "testnet" }),
}));

function wrapper(queryClient: QueryClient) {
  const Wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  Wrapper.displayName = "QueryWrapper";
  return Wrapper;
}

afterEach(() => {
  vi.restoreAllMocks();
  getPerpCategories.mockReset();
});

describe("usePerpCategories", () => {
  it("发布完整查询状态，并在 5 分钟 TTL 内复用缓存、过期后重新取数", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    getPerpCategories.mockResolvedValue([
      ["xyz:NVDA", "stocks"],
      ["flx:TSLA", "Equities"],
      ["rawr:BIGMENG", "BIG MEONG"],
    ]);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const queryWrapper = wrapper(queryClient);

    const first = renderHook(() => usePerpCategories(), { wrapper: queryWrapper });
    await waitFor(() => expect(first.result.current.data?.size).toBe(3));
    expect(first.result.current.data?.get("flx:TSLA")).toBe("Equities");
    first.unmount();

    now += 5 * 60_000 - 1;
    const withinTtl = renderHook(() => usePerpCategories(), { wrapper: queryWrapper });
    await waitFor(() => expect(withinTtl.result.current.data?.size).toBe(3));
    expect(getPerpCategories).toHaveBeenCalledOnce();
    withinTtl.unmount();

    getPerpCategories.mockRejectedValueOnce(new Error("perpCategories unavailable"));
    now += 2;
    const expired = renderHook(() => usePerpCategories(), { wrapper: queryWrapper });
    await waitFor(() => expect(getPerpCategories).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(expired.result.current.error?.message).toBe("perpCategories unavailable"),
    );
  });
});
