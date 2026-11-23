// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { useRefreshAccountBalances } from "./useRefreshAccountBalances";

const USER = "0xabc" as Address;

const refreshPerpsAccounts = vi.fn((_reads: readonly string[]) => Promise.resolve());
const refreshSpotAccount = vi.fn(() => Promise.resolve());
const useRefreshSpotAccountSpy = vi.fn((_address: Address | undefined) => refreshSpotAccount);

vi.mock("@sigla/perps", () => ({
  useRefreshPerpsAccounts: () => refreshPerpsAccounts,
}));
vi.mock("@sigla/spot", () => ({
  useRefreshSpotAccount: (address: Address | undefined) => useRefreshSpotAccountSpy(address),
}));

function setup() {
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useRefreshAccountBalances(USER), { wrapper });
  return { result, invalidate };
}

beforeEach(() => {
  vi.clearAllMocks();
  refreshPerpsAccounts.mockImplementation(() => Promise.resolve());
  refreshSpotAccount.mockImplementation(() => Promise.resolve());
});

describe("useRefreshAccountBalances（资金动作写后回读）", () => {
  it("一次回读 perps 账户摘要、该地址 spot 余额与 portfolio 资金历史", async () => {
    const { result, invalidate } = setup();

    await act(async () => {
      await result.current();
    });

    expect(refreshPerpsAccounts).toHaveBeenCalledWith(["account"]);
    expect(useRefreshSpotAccountSpy).toHaveBeenCalledWith(USER);
    expect(refreshSpotAccount).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["portfolio"] });
  });

  it("一条来源失败不挡其余，也不外抛", async () => {
    refreshPerpsAccounts.mockRejectedValue(new Error("perps down"));
    const { result, invalidate } = setup();

    await act(async () => {
      await expect(result.current()).resolves.toBeUndefined();
    });

    expect(refreshSpotAccount).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["portfolio"] });
  });
});
