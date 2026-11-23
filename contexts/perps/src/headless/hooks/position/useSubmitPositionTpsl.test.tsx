// @vitest-environment jsdom
/**
 * useSubmitPositionTpsl —— 提交编排（先撤后建 + 结构化 outcome，无 toast）：
 * 1. blocked：草稿评估未过 → 不碰 repo
 * 2. ok：整仓先撤旧（有旧单→canceledExisting）再提交成功
 * 3. rejected：某子单被拒 → detail 透传
 * 4. unknown：撤旧成功但提交结果不明 → 不报拒绝，canceledExisting:true
 * 提交结果三分与回读归 `OrderSubmitter.submitBatch`（见 orderPlacement.integration.test），这里只钉映射。
 */
import type { JSX, PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Cloid } from "@sigla/shared-kernel";

import type { OrderSubmissionOutcome } from "../../../application/order/submit/OrderSubmitter";
import type {
  PositionTpslDraft,
  PositionTpslLegDraft,
} from "../../../application/position/PositionTpsl";
import { Order, type OrderFields } from "../../../domain/entities/Order";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position } from "../../../domain/entities/Position";
import { useExchangeBundle } from "../order/useExchangeRepo";
import { createOrderSubmitter } from "../order/useOrderSubmitOutcome";
import { useSubmitPositionTpsl, type PositionTpslSubmitPlan } from "./useSubmitPositionTpsl";

vi.mock("@sigla/account", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/account")>()),
  useTradingSigner: () => ({}),
}));
// 写后回读走 `runtime.account.<feed>.refreshAll`（SIG-64）：替身补齐回读用到的 feed，回读照常完成。
const accountRefresh = vi.hoisted(() => ({
  openOrders: vi.fn(() => Promise.resolve()),
  summary: vi.fn(() => Promise.resolve()),
}));
vi.mock("../../providers/perpsRuntimeSlot", () => ({
  usePerpsRuntime: () => ({
    info: {},
    account: {
      openOrders: { refreshAll: accountRefresh.openOrders },
      summary: { refreshAll: accountRefresh.summary },
    },
  }),
}));
vi.mock("../order/useExchangeRepo", () => ({ useExchangeBundle: vi.fn() }));
vi.mock("../order/useOrderSubmitOutcome", () => ({ createOrderSubmitter: vi.fn() }));
const useExchangeBundleMock = vi.mocked(useExchangeBundle);
const createOrderSubmitterMock = vi.mocked(createOrderSubmitter);

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 10,
  onlyIsolated: false,
  isDelisted: false,
});
const position = new Position({
  coin: "BTC",
  signedSize: "2",
  entryPrice: "50000",
  leverage: 10,
  marginMode: "isolated",
});

function leg(triggerPrice: string): PositionTpslLegDraft {
  return { enabled: triggerPrice !== "", orderType: "market", triggerPrice, limitPrice: "" };
}
const emptyLeg: PositionTpslLegDraft = leg("");

function draft(overrides: Partial<PositionTpslDraft> = {}): PositionTpslDraft {
  return { mode: "entire", fixedSize: "", tp: leg("60000"), sl: emptyLeg, ...overrides };
}

function wholeSlOrder(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 1,
    coin: "BTC",
    side: "sell",
    limitPrice: "45000",
    size: "0",
    originalSize: "0",
    timestamp: 1,
    reduceOnly: true,
    orderType: "Stop Market",
    triggerCondition: "Price below 45000",
    triggerPrice: "45000",
    tif: null,
    isPositionTpsl: true,
    ...overrides,
  });
}

function plan(overrides: Partial<PositionTpslSubmitPlan> = {}): PositionTpslSubmitPlan {
  return { position, market, draft: draft(), markPrice: "50000", existingOrders: [], ...overrides };
}

function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function wrapperFor(qc: QueryClient): (props: PropsWithChildren) => JSX.Element {
  return function Wrapper({ children }: PropsWithChildren): JSX.Element {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };
}

const CLOID = "0x00000000000000000000000000000001" as Cloid;

function renderSubmit(outcome?: OrderSubmissionOutcome) {
  const cancelOrders = vi.fn().mockResolvedValue(undefined);
  const submitBatch = vi.fn().mockResolvedValue(outcome);
  useExchangeBundleMock.mockReturnValue({ repo: { cancelOrders } } as unknown as ReturnType<
    typeof useExchangeBundle
  >);
  createOrderSubmitterMock.mockReturnValue({ submitBatch } as unknown as ReturnType<
    typeof createOrderSubmitter
  >);
  return { cancelOrders, submitBatch, ...renderSubmitHook() };
}

function renderSubmitHook() {
  return renderHook(() => useSubmitPositionTpsl(), {
    wrapper: wrapperFor(createQueryClient()),
  });
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const ACCEPTED: OrderSubmissionOutcome = {
  status: "accepted",
  acceptance: "all",
  attempts: [{ cloid: CLOID, role: "tp", index: 0, status: "accepted", orderStatus: "open" }],
};

describe("useSubmitPositionTpsl", () => {
  it("blocked：评估未过 → 不碰 repo", async () => {
    const { result, cancelOrders, submitBatch } = renderSubmit();

    const outcome = await result.current.submit(plan({ draft: draft({ tp: emptyLeg }) }));

    expect(outcome).toEqual({ kind: "blocked", blocker: "missingLeg" });
    expect(cancelOrders).not.toHaveBeenCalled();
    expect(submitBatch).not.toHaveBeenCalled();
  });

  it("ok：整仓有旧单 → 先撤（canceledExisting）再按 positionTpsl 批量提交 reduce-only 触发单", async () => {
    const { result, cancelOrders, submitBatch } = renderSubmit(ACCEPTED);

    const outcome = await result.current.submit(plan({ existingOrders: [wholeSlOrder()] }));

    expect(cancelOrders).toHaveBeenCalledOnce();
    expect(submitBatch).toHaveBeenCalledWith({
      grouping: "positionTpsl",
      entries: [
        expect.objectContaining({
          market,
          side: "sell",
          reduceOnly: true,
          type: expect.objectContaining({ kind: "trigger", tpsl: "tp", triggerPrice: "60000" }),
        }),
      ],
    });
    expect(outcome).toEqual({ kind: "ok", canceledExisting: true });
  });

  it("ok：无旧单 → canceledExisting:false", async () => {
    const { result } = renderSubmit(ACCEPTED);

    const outcome = await result.current.submit(plan());

    expect(outcome).toEqual({ kind: "ok", canceledExisting: false });
    // 提交落定后回读全部在订地址的挂单。
    await vi.waitFor(() => expect(accountRefresh.openOrders).toHaveBeenCalledOnce());
    expect(accountRefresh.summary).not.toHaveBeenCalled();
  });

  it("rejected：子单被拒 → detail 透传", async () => {
    const { result } = renderSubmit({
      status: "rejected",
      attempts: [{ cloid: CLOID, role: "tp", index: 0, status: "rejected", reason: "HL reject" }],
      reason: "HL reject",
    });

    const outcome = await result.current.submit(plan());

    expect(outcome).toEqual({ kind: "rejected", detail: "HL reject", canceledExisting: false });
  });

  it("unknown：撤旧成功但提交结果不明 → 不报拒绝，canceledExisting:true", async () => {
    const { result } = renderSubmit({
      status: "unknown",
      attempts: [{ cloid: CLOID, role: "tp", index: 0, status: "unknown" }],
    });

    const outcome = await result.current.submit(plan({ existingOrders: [wholeSlOrder()] }));

    expect(outcome).toEqual({ kind: "unknown", canceledExisting: true });
  });
});
