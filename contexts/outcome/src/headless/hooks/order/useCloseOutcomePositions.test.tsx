// @vitest-environment jsdom
/**
 * useCloseOutcomePositions —— 批量平仓的唯一提交点（ADR-0108 决策 7 把它从壳搬回内核）。
 * 壳侧只剩 toast 绑定，故「repo 真的收到 plans」与「未开启交易时回 notSent」只有这里守得住。
 */
import type { JSX, PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { OutcomeClosePlan } from "../../../application/order/closeOutcomePositions";
import { useCloseOutcomePositions } from "./useCloseOutcomePositions";
import { useOutcomeExchangeRepo } from "./useOutcomeExchangeRepo";

vi.mock("@sigla/account", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/account")>()),
  useTradingSigner: () => ({}),
  // 未决写尝试账本（ADR-0204）：本测只守提交与汇总，不登记。
  useUnresolvedWriteAttemptStore: () => ({
    register: () => undefined,
    resolve: () => undefined,
    isUnresolved: () => false,
  }),
}));
vi.mock("./useOutcomeExchangeRepo", () => ({ useOutcomeExchangeRepo: vi.fn() }));
vi.mock("../../providers/outcomeRuntimeSlot", () => ({
  useOutcomeRuntime: () => ({ isOnline: () => true, info: {} }),
}));

const useOutcomeExchangeRepoMock = vi.mocked(useOutcomeExchangeRepo);

function wrapper({ children }: PropsWithChildren): JSX.Element {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("useCloseOutcomePositions", () => {
  it("把每条 plan 发给 repo 并汇总受理与失败笔数", async () => {
    const submitOrder = vi
      .fn()
      .mockResolvedValueOnce({ status: "filled" })
      .mockResolvedValueOnce({ status: "error", error: "HL reject" });
    useOutcomeExchangeRepoMock.mockReturnValue({
      submitOrder,
      signerAddress: vi.fn().mockResolvedValue(null),
    } as unknown as ReturnType<typeof useOutcomeExchangeRepo>);
    // 平仓价走「协议量化」门（ADR-0134）；此处只需恒等桩，方向本身在 OutcomeMarket 单测锁。
    const market = {
      roundToValidTick: (price: { toString: () => string }) => price.toString(),
    };
    const plans = [
      { market, outcomeSide: "yes", size: "1", mid: "0.5" },
      { market, outcomeSide: "no", size: "2", mid: "0.5" },
    ] as unknown as ReadonlyArray<OutcomeClosePlan>;

    const { result } = renderHook(() => useCloseOutcomePositions("all"), { wrapper });
    const outcome = await result.current.mutateAsync(plans);

    expect(submitOrder).toHaveBeenCalledTimes(2);
    expect(outcome).toMatchObject({
      status: "accepted",
      code: "closeAll.submitted",
      params: { submitted: "1", failed: "1" },
    });
  });

  it("未开启交易（无 repo）时回 notSent 回执，不静默当成已提交", async () => {
    useOutcomeExchangeRepoMock.mockReturnValue(undefined);

    const { result } = renderHook(() => useCloseOutcomePositions("all"), { wrapper });

    await expect(result.current.mutateAsync([{} as OutcomeClosePlan])).resolves.toMatchObject({
      status: "notSent",
      code: "close.notSent",
    });
  });
});
