// @vitest-environment jsdom
// 持仓表读状态（SIGLA-1229）。
//
// 持仓行来自 WS `allDexsClearinghouseState`（无 REST、无失败通道）× 全 DEX 市场目录：
// 只看 WS 帧会让「WS 与 /info 同时不可用」永久停在 loading。判别落在三件事上：
//   ① 无 WS 帧时，账户快照 REST（WS 不健康时的 5s 轮询兜底）终态失败 ⇒ error；
//   ② 市场目录（行按 coin join）失败 ⇒ error；
//   ③ 有 WS 帧即 ready，不被 REST 噪声拖成失败（WS 健康时 REST 本就停轮询）。
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";

import { useAccountPositionsRead } from "./useAccountPositionsRead";

const USER = "0x1111111111111111111111111111111111111111" as Address;

const mocks = vi.hoisted(() => ({
  positions: vi.fn(),
  summary: vi.fn(),
  markets: vi.fn(),
}));

vi.mock("@sigla/perps", () => ({
  usePerpsOpenPositions: mocks.positions,
  useAccountSummary: mocks.summary,
  useAllPerpMarkets: mocks.markets,
}));

const ROW = { position: { coin: "SOL" } };

function setup(overrides: {
  positions?: { data: ReadonlyArray<unknown> | undefined; isLoading?: boolean };
  summary?: { isError?: boolean; refetch?: () => Promise<unknown> };
  markets?: { isReady?: boolean; isError?: boolean; refetch?: () => Promise<unknown> };
}) {
  mocks.positions.mockReturnValue({ data: undefined, isLoading: true, ...overrides.positions });
  mocks.summary.mockReturnValue({
    isError: false,
    refetch: async () => undefined,
    ...overrides.summary,
  });
  mocks.markets.mockReturnValue({
    isReady: true,
    isError: false,
    refetch: async () => undefined,
    ...overrides.markets,
  });
}

afterEach(() => vi.resetAllMocks());

describe("useAccountPositionsRead（SIGLA-1229）", () => {
  it("有 WS 帧：ready，零行是真实空态", () => {
    setup({ positions: { data: [], isLoading: false } });
    const { result } = renderHook(() => useAccountPositionsRead(USER, ACTIVE_MARKET_DATA_DEMAND));
    expect(result.current).toEqual({ kind: "ready", rows: [] });
  });

  it("无 WS 帧、REST 未失败：loading", () => {
    setup({});
    const { result } = renderHook(() => useAccountPositionsRead(USER, ACTIVE_MARKET_DATA_DEMAND));
    expect(result.current.kind).toBe("loading");
  });

  it("无 WS 帧且账户快照 REST 终态失败：error（不是永久骨架），Retry 只重取账户快照", async () => {
    const summaryRefetch = vi.fn(async () => undefined as unknown);
    const marketsRefetch = vi.fn(async () => undefined as unknown);
    setup({
      summary: { isError: true, refetch: summaryRefetch },
      markets: { refetch: marketsRefetch },
    });
    const { result } = renderHook(() => useAccountPositionsRead(USER, ACTIVE_MARKET_DATA_DEMAND));
    if (result.current.kind !== "error") throw new Error(`got ${result.current.kind}`);
    const { retry } = result.current;
    await act(async () => {
      retry();
    });
    expect(summaryRefetch).toHaveBeenCalledTimes(1);
    expect(marketsRefetch).not.toHaveBeenCalled();
  });

  it("市场目录失败（行 join 不上）：error，Retry 只重取市场目录", async () => {
    const summaryRefetch = vi.fn(async () => undefined as unknown);
    const marketsRefetch = vi.fn(async () => undefined as unknown);
    setup({
      markets: { isReady: false, isError: true, refetch: marketsRefetch },
      summary: { refetch: summaryRefetch },
    });
    const { result } = renderHook(() => useAccountPositionsRead(USER, ACTIVE_MARKET_DATA_DEMAND));
    if (result.current.kind !== "error") throw new Error(`got ${result.current.kind}`);
    const { retry } = result.current;
    await act(async () => {
      retry();
    });
    expect(marketsRefetch).toHaveBeenCalledTimes(1);
    expect(summaryRefetch).not.toHaveBeenCalled();
  });

  it("已有 WS 帧时账户快照 REST 报错不拖成失败（WS 健康时 REST 本就不轮询）", () => {
    setup({ positions: { data: [ROW], isLoading: false }, summary: { isError: true } });
    const { result } = renderHook(() => useAccountPositionsRead(USER, ACTIVE_MARKET_DATA_DEMAND));
    expect(result.current).toEqual({ kind: "ready", rows: [ROW] });
  });

  it("恢复后自动回到 ready：错误清掉、WS 帧到位", () => {
    setup({ summary: { isError: true } });
    const { result, rerender } = renderHook(() =>
      useAccountPositionsRead(USER, ACTIVE_MARKET_DATA_DEMAND),
    );
    expect(result.current.kind).toBe("error");
    setup({ positions: { data: [ROW], isLoading: false } });
    rerender();
    expect(result.current).toEqual({ kind: "ready", rows: [ROW] });
  });

  it("无地址：unavailable（呈现不变）", () => {
    setup({});
    const { result } = renderHook(() =>
      useAccountPositionsRead(undefined, ACTIVE_MARKET_DATA_DEMAND),
    );
    expect(result.current.kind).toBe("unavailable");
  });
});
