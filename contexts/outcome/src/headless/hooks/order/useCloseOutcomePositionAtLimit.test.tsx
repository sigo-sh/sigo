// @vitest-environment jsdom
/**
 * useCloseOutcomePositionAtLimit —— 行内 Limit 平仓的唯一提交点。壳侧只剩 toast 绑定，故
 * 「vars 真的发给 repo」与「未开启交易时回 notSent」只有这里守得住（镜像 useCloseOutcomePositions.test.tsx）。
 */
import type { JSX, PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { OutcomeLimitOrderVars } from "../../../application/order/OutcomeOrderAssessment";
import { useCloseOutcomePositionAtLimit } from "./useCloseOutcomePositionAtLimit";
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

const vars = {
  kind: "limit",
  market: { toWirePrice: (v: string) => v, formatSize: (v: string) => v },
  side: "sell",
  outcomeSide: "yes",
  size: "18",
  price: "0.54",
  tif: "Gtc",
} as unknown as OutcomeLimitOrderVars;

describe("useCloseOutcomePositionAtLimit", () => {
  it("把 vars 发给 repo.submitOrder 并回传结果", async () => {
    const submitOrder = vi.fn().mockResolvedValue({ status: "resting", oid: 7 });
    useOutcomeExchangeRepoMock.mockReturnValue({
      submitOrder,
      signerAddress: vi.fn().mockResolvedValue(null),
    } as unknown as ReturnType<typeof useOutcomeExchangeRepo>);

    const { result } = renderHook(() => useCloseOutcomePositionAtLimit(), { wrapper });
    const outcome = await result.current.mutateAsync(vars);

    expect(submitOrder).toHaveBeenCalledWith(vars.market, {
      side: "sell",
      outcomeSide: "yes",
      size: "18",
      price: "0.54",
      tif: "Gtc",
    });
    expect(outcome).toMatchObject({ status: "accepted", code: "closeLimit.placed" });
  });

  it("未开启交易（无 repo）时回 notSent 回执，不静默当成已提交", async () => {
    useOutcomeExchangeRepoMock.mockReturnValue(undefined);

    const { result } = renderHook(() => useCloseOutcomePositionAtLimit(), { wrapper });

    await expect(result.current.mutateAsync(vars)).resolves.toMatchObject({
      status: "notSent",
      code: "close.notSent",
    });
  });
});
