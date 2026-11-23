// @vitest-environment jsdom
import { useEffect, type ReactNode } from "react";
import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TradingSigner } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import type { ChaseId, ChaseRunner } from "@sigla/trading-kernel";

import { SpotMarket } from "../../domain/entities/SpotMarket";
import { SpotOrderSession } from "../../domain/order/SpotOrderSession";
import { useSpotChaseRunner } from "./spotChaseRunnerContext";
import { SpotChaseRunnerProvider } from "./SpotChaseRunnerProvider";

function PlatformRuntimeWrapper({ children }: { readonly children: ReactNode }) {
  return (
    <RuntimeRegistryProvider
      create={() => [bindRuntime(platformRuntimeSlot, createTestPlatformRuntime())]}
    >
      {children}
    </RuntimeRegistryProvider>
  );
}

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 1,
  assetIndex: 1,
  wsCoin: "@1",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x01",
  isCanonical: false,
  isStrict: false,
});
const address = "0x0000000000000000000000000000000000000001";
let fillListener:
  | ((
      fills: ReadonlyArray<{ cloid?: `0x${string}`; tid: number; px: string; sz: string }>,
      isSnapshot: boolean,
    ) => void)
  | undefined;
let runner: ChaseRunner<SpotMarket> | null = null;
let bid = "10";
let ask = "10.01";
let oid = 0;
const cancelOrder = vi.fn();
const getOrderAuthority = vi.fn();
const submitOrder = vi.fn(async (_market, vars: { cloid: `0x${string}` }) => ({
  status: "resting" as const,
  cloid: vars.cloid,
  oid: (oid += 1),
}));
const session = new SpotOrderSession({ cloidGen: { next: () => "0x01" } });

vi.mock("@sigla/account", async (importOriginal) => {
  // 稳定引用：它进 runner 的 useMemo 依赖，每次渲染换实例会重建 runner。
  const unresolvedStore = { register: () => undefined, resolve: () => undefined };
  return {
    ...(await importOriginal<typeof import("@sigla/account")>()),
    useTradingSigner: () => ({ accountAddress: address }),
    useUnresolvedWriteAttemptStore: () => unresolvedStore,
  };
});
vi.mock("../hooks/order/useSpotExchangeRepo", () => ({
  useSpotExchangeBundle: (signer: TradingSigner | undefined) =>
    signer ? { addr: address, repo: { submitOrder, cancelOrder }, session } : undefined,
}));
vi.mock("./spotRuntimeSlot", () => ({
  useSpotRuntime: () => ({
    bboFeed: {
      retain: () => () => undefined,
      receivedFor: () => ({
        getState: () => ({ snapshot: { bid: { px: bid }, ask: { px: ask } } }),
      }),
    },
    sub: {
      subscribeUserFills: (_address: string, cb: typeof fillListener) => {
        fillListener = cb;
        return () => {
          fillListener = undefined;
        };
      },
      subscribeOpenOrders: () => () => undefined,
    },
    info: { getOrderAuthority },
  }),
}));

function Probe() {
  const value = useSpotChaseRunner();
  useEffect(() => {
    runner = value;
    return () => {
      runner = null;
    };
  }, [value]);
  return null;
}

afterEach(() => {
  runner = null;
  fillListener = undefined;
  cancelOrder.mockReset();
  submitOrder.mockClear();
  getOrderAuthority.mockReset();
  bid = "10";
  ask = "10.01";
  oid = 0;
  vi.useRealTimers();
});

describe("SpotChaseRunnerProvider", () => {
  it("把明确 429 保留为有界 startup retry，并只发布一次失败", async () => {
    vi.useFakeTimers();
    submitOrder
      .mockRejectedValueOnce(new Error("429 Too Many Requests - null"))
      .mockRejectedValueOnce(new Error("429 Too Many Requests - null"))
      .mockRejectedValueOnce(new Error("429 Too Many Requests - null"));
    render(
      <SpotChaseRunnerProvider>
        <Probe />
      </SpotChaseRunnerProvider>,
      { wrapper: PlatformRuntimeWrapper },
    );
    const failureNotice = vi.fn();
    runner?.subscribeFailures(failureNotice);
    const start = runner?.start({
      market,
      side: "buy",
      size: "1",
      reduceOnly: false,
      boundaryPrice: null,
    });
    const rejected = expect(start).rejects.toThrow("429 Too Many Requests - null");

    await act(async () => vi.advanceTimersByTimeAsync(2_000));

    await rejected;
    expect(submitOrder).toHaveBeenCalledTimes(3);
    expect(runner?.sessionsSnapshot()).toEqual([]);
    expect(failureNotice).toHaveBeenCalledOnce();
  });

  it("把 Spot userFills 接入 runner 并完成会话", async () => {
    render(
      <SpotChaseRunnerProvider>
        <Probe />
      </SpotChaseRunnerProvider>,
      { wrapper: PlatformRuntimeWrapper },
    );
    let chaseId = "";
    await act(async () => {
      chaseId =
        (await runner?.start({
          market,
          side: "buy",
          size: "1",
          reduceOnly: false,
          boundaryPrice: null,
        })) ?? "";
    });
    const cloid = runner?.get(chaseId as ChaseId)?.currentLeg?.cloid;
    expect(cloid).toBeDefined();
    if (!cloid) throw new Error("期望 Chase 当前腿带 cloid");
    const fillNotice = vi.fn();
    runner?.subscribeFills(fillNotice);

    act(() => fillListener?.([{ cloid, tid: 1, px: "10", sz: "0.4" }], true));
    expect(fillNotice).not.toHaveBeenCalled();
    expect(runner?.get(chaseId as ChaseId)).toMatchObject({
      status: "active",
      remainingSize: "0.6",
    });

    act(() => fillListener?.([{ cloid, tid: 2, px: "10", sz: "0.6" }], false));

    expect(runner?.get(chaseId as ChaseId)).toMatchObject({
      status: "completed",
      remainingSize: "0",
      filledNotional: "10",
    });
    expect(fillNotice).toHaveBeenCalledOnce();
    expect(fillNotice).toHaveBeenCalledWith({
      chaseId,
      market,
      side: "buy",
      size: "0.6",
      price: "10",
    });
  });

  it("通过 Spot repo 与 orderStatus 完成重价和终止", async () => {
    vi.useFakeTimers();
    getOrderAuthority.mockResolvedValue({
      status: "existing",
      orderStatus: "canceled",
      oid: 1,
      remainingSize: "1",
    });
    render(
      <SpotChaseRunnerProvider>
        <Probe />
      </SpotChaseRunnerProvider>,
      { wrapper: PlatformRuntimeWrapper },
    );
    let chaseId = "";
    await act(async () => {
      chaseId =
        (await runner?.start({
          market,
          side: "buy",
          size: "1",
          reduceOnly: false,
          boundaryPrice: null,
        })) ?? "";
    });

    bid = "10.02";
    ask = "10.03";
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(cancelOrder).toHaveBeenCalledTimes(1);
    expect(getOrderAuthority).toHaveBeenCalled();
    expect(submitOrder).toHaveBeenCalledTimes(2);

    await act(async () => runner?.terminate(chaseId as ChaseId));
    expect(cancelOrder).toHaveBeenCalledTimes(2);
    expect(runner?.get(chaseId as ChaseId)).toMatchObject({ status: "stopped", currentLeg: null });
  });
});
