// @vitest-environment jsdom
/**
 * useTopHolders —— hook → fetch 的接线（取数契约本身在 `fetchHolders` 的测试里）。
 *
 * 盯死三条：① 锚不成立（`conditionId === ""`）= **不发请求**（不是「查了个空」——两者在空态上必须
 * 区分得出）；② 换锚 = 换 queryKey（切窗 / 换腿必须重取，复用上一条腿的榜就是印别的盘的持仓）；
 * ③ 列组装的结果原样出门（domain 纯函数，hook 不另算一份）。
 */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { HoldersColumnsRef } from "../../../domain/calculators/market/holdersColumns";
import { projectPredictionHolder } from "../../../domain/entities/PredictionHolder";
import { fetchHolders } from "../../../infrastructure/data-api/fetchHolders";
import { useTopHolders } from "./useTopHolders";

vi.mock("../../../infrastructure/data-api/fetchHolders", () => ({
  fetchHolders: vi.fn(() => Promise.resolve([])),
}));

const mockFetch = vi.mocked(fetchHolders);

const refOf = (conditionId: string): HoldersColumnsRef => ({
  conditionId,
  columns: [
    { tokenId: "up", label: "Up", sideIndex: 0, isYesNo: false },
    { tokenId: "down", label: "Down", sideIndex: 1, isYesNo: false },
  ],
});

const holder = (wallet: string) =>
  projectPredictionHolder({
    proxyWallet: wallet,
    name: "",
    pseudonym: "",
    displayUsernamePublic: false,
    avatarUrl: null,
    shares: new BigNumber("10"),
  });

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  };
}

afterEach(() => {
  mockFetch.mockClear();
});

describe("useTopHolders — 取数闸", () => {
  it('🔴 `conditionId === ""` ⇒ **零网络请求**，两列仍在（列头照渲、栅格不塌）', async () => {
    const { result } = renderHook(() => useTopHolders(refOf("")), { wrapper: makeWrapper() });

    // 给 React Query 一个发请求的机会，再断言它没发。
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.current.columns).toHaveLength(2);
    expect(result.current.columns.map((column) => column.holders)).toEqual([[], []]);
  });

  it("有锚 ⇒ `conditionId` 透传到 fetchHolders", async () => {
    renderHook(() => useTopHolders(refOf("0xcond")), { wrapper: makeWrapper() });

    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith(expect.objectContaining({ conditionId: "0xcond" })),
    );
  });

  it("换锚（切窗 / 换腿）= 换 queryKey ⇒ 重取，不复用上一条腿的榜", async () => {
    const wrapper = makeWrapper();
    const { rerender } = renderHook((conditionId: string) => useTopHolders(refOf(conditionId)), {
      wrapper,
      initialProps: "0xfirst",
    });
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));

    rerender("0xsecond");

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    expect(mockFetch).toHaveBeenLastCalledWith(
      expect.objectContaining({ conditionId: "0xsecond" }),
    );
  });
});

describe("useTopHolders — 列组装", () => {
  it("按 `token` join 落到两列（组序打乱不影响，派生在 domain 不在 hook）", async () => {
    mockFetch.mockResolvedValueOnce([
      { tokenId: "down", holders: [holder("0xb")] },
      { tokenId: "up", holders: [holder("0xa")] },
    ]);

    const { result } = renderHook(() => useTopHolders(refOf("0xcond")), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.columns[0].holders).toHaveLength(1));
    expect(
      result.current.columns.map((column) => column.holders.map((row) => row.proxyWallet)),
    ).toEqual([["0xa"], ["0xb"]]);
  });
});
