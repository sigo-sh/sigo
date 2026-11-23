import type { ReactNode } from "react";
import { HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AccountSessionProvider, type AccountContextValue } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  asAddress,
  DATA_ONLY_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
} from "@sigla/shared-kernel";
import {
  createTestPlatformRuntime,
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import type { ChaseRunner, ChaseSession } from "../../../application/order/chase/ChaseRunner";
import { AccountSummary } from "../../../domain/entities/AccountSummary";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { orderDraftTestDriver, seedOrderDraft } from "../../../testing";
import { ChaseRunnerContext } from "../../providers/chaseRunnerContext";
import { PerpsRuntimeProvider } from "../../providers/PerpsRuntimeProvider";
import { useAssetCtx } from "../market-data/useAssetCtx";
import { resolveAccountReadState, useOrderTicket } from "./useOrderTicket";
import { useOrderTicketSelection } from "./useOrderTicketSelection";

/** 跨市场 Chase seam 进 runtime 依赖：须稳定引用，内联箭头会让每次渲染重建票据。 */
const readNoOtherChase = () => 0;

const account = new AccountSummary({
  address: asAddress("0x1111111111111111111111111111111111111111"),
  accountValue: "1000",
  totalMarginUsed: "0",
  withdrawable: "1000",
  positions: [],
});

const btcMarket = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});
const ethMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

describe("resolveAccountReadState", () => {
  it("后台请求失败时不把缓存账户降级成 loaded-empty", () => {
    expect(
      resolveAccountReadState({
        address: account.address,
        account,
        isError: true,
      }),
    ).toEqual({ status: "error", cachedAccount: account });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function environment() {
  const sdk = new FakeSubscriptionClient();
  const writes = vi.fn();
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/exchange")) {
      writes();
      throw new Error("Unexpected write");
    }
    const request = JSON.parse(String(init?.body));
    if (request.type === "l2Book")
      return Response.json({ coin: request.coin, time: 1, levels: [[], []] });
    throw new Error(`Unexpected info ${request.type}`);
  });
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const deps = {
    infoClient: new InfoClient({ transport: new HttpTransport() }),
    ...sdk.realtime(),
    network: "testnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const auth = {
    masterWallet: null,
    agentWallet: null,
    state: { kind: "SignedOut" },
  } as AccountContextValue;
  const platform = createTestPlatformRuntime();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={query}>
      <RuntimeRegistryProvider create={() => [bindRuntime(platformRuntimeSlot, platform)]}>
        <AccountSessionProvider value={auth}>
          <PerpsRuntimeProvider deps={deps}>{children}</PerpsRuntimeProvider>
        </AccountSessionProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  const push = (coin: string, mid: string) =>
    sdk.push(
      "activeAssetCtx",
      { coin },
      {
        coin,
        ctx: {
          midPx: mid,
          markPx: mid,
          funding: "0",
          openInterest: "1",
          prevDayPx: mid,
          dayNtlVlm: "1",
          oraclePx: mid,
        },
      },
    );
  return { wrapper, sdk, writes, query, push, info: deps.infoClient };
}

describe("useOrderTicket market transition", () => {
  it("已连接首帧不把占位mode当权威，activeAssetData到达立即恢复Margin估算", async () => {
    const env = environment();
    const { result, unmount } = renderHook(
      () =>
        useOrderTicket({
          market: btcMarket,
          address: account.address,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper: env.wrapper },
    );
    act(() => {
      // 账户摘要走 feed（SIG-64）：WS 推一帧 perp 快照即落地（与 `account` 同值）。
      env.sdk.push(
        "clearinghouseState",
        { user: account.address },
        {
          user: account.address,
          clearinghouseState: {
            marginSummary: {
              accountValue: "1000",
              totalNtlPos: "0",
              totalRawUsd: "1000",
              totalMarginUsed: "0",
            },
            crossMarginSummary: {
              accountValue: "1000",
              totalNtlPos: "0",
              totalRawUsd: "1000",
              totalMarginUsed: "0",
            },
            crossMaintenanceMarginUsed: "0",
            withdrawable: "1000",
            assetPositions: [],
            time: 0,
          },
        },
      );
      seedOrderDraft({ tab: "market", sizeInput: "0.001" }, btcMarket.coin);
      env.push("BTC", "50000");
    });
    await waitFor(() => expect(result.current.display.getSnapshot().fields.size).toBe("0.001"));
    expect(result.current.display.getSnapshot().buy.footer.marginRequired).toEqual({
      kind: "unknown",
    });
    act(() =>
      env.sdk.push(
        "activeAssetData",
        { user: account.address, coin: "BTC" },
        {
          user: account.address,
          coin: "BTC",
          leverage: { type: "cross", value: 8 },
          availableToTrade: ["1000", "1000"],
          maxTradeSzs: ["1", "1"],
          markPx: "50000",
        },
      ),
    );
    await waitFor(() =>
      expect(result.current.display.getSnapshot().buy.footer.marginRequired.kind).toBe("value"),
    );
    const margin = result.current.display.getSnapshot().buy.footer.marginRequired;
    if (margin.kind === "value") expect(margin.value.amount.toFixed()).toBe("6.25");
    expect(env.writes).not.toHaveBeenCalled();
    unmount();
  });
  it("展示消费者隐藏后保留画面且不响应共享行情，最后使用者才退订", async () => {
    const env = environment();
    const business = renderHook(() => useAssetCtx("BTC", ACTIVE_MARKET_DATA_DEMAND), {
      wrapper: env.wrapper,
    });
    const display = renderHook(
      ({ active }) =>
        useAssetCtx("BTC", active ? ACTIVE_MARKET_DATA_DEMAND : IDLE_MARKET_DATA_DEMAND),
      {
        wrapper: env.wrapper,
        initialProps: { active: true },
      },
    );
    act(() => env.push("BTC", "58000"));
    await waitFor(() => expect(display.result.current?.markPx).toBe("58000"));
    display.rerender({ active: false });
    act(() => env.push("BTC", "59000"));
    await waitFor(() => expect(business.result.current?.markPx).toBe("59000"));
    expect(display.result.current?.markPx).toBe("58000");
    business.unmount();
    await waitFor(() => expect(env.sdk.activeKeys()).toEqual([]));
    display.rerender({ active: true });
    act(() => env.push("BTC", "60000"));
    await waitFor(() => expect(display.result.current?.markPx).toBe("60000"));
    display.unmount();
  });

  it("隐藏冻结一切展示发布（含编辑），返回时读出最新草稿与行情", async () => {
    const env = environment();
    const { result, rerender, unmount } = renderHook(
      ({ displayActive }) =>
        useOrderTicket({
          market: btcMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand: displayActive ? ACTIVE_MARKET_DATA_DEMAND : IDLE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper: env.wrapper, initialProps: { displayActive: true } },
    );
    await waitFor(() => expect(env.sdk.activeKeys()).toContain("activeAssetCtx:BTC"));
    act(() => {
      env.push("BTC", "58000");
      result.current.dispatch({ type: "enterPrice", value: "57000" });
    });
    const ticket = result.current;
    const before = ticket.display.getSnapshot();
    const seen = vi.fn();
    const off = ticket.display.subscribe(seen);
    act(() => env.push("BTC", "59000"));
    rerender({ displayActive: false });
    await waitFor(() => expect(env.sdk.activeKeys()).toEqual([]));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    expect(ticket.display.getSnapshot()).toBe(before);
    expect(seen).not.toHaveBeenCalled();
    const nextBasis = before.fields.orderBasis === "size" ? "value" : "size";
    act(() => ticket.dispatch({ type: "switchSizeBasis", basis: nextBasis }));
    expect(ticket.display.getSnapshot()).toBe(before);
    expect(seen).not.toHaveBeenCalled();
    expect(result.current).toBe(ticket);
    rerender({ displayActive: true });
    await waitFor(() => expect(ticket.display.getSnapshot().fields.orderBasis).toBe(nextBasis));
    await waitFor(() => expect(env.sdk.activeKeys()).toContain("activeAssetCtx:BTC"));
    act(() => env.push("BTC", "60000"));
    await waitFor(() => expect(ticket.display.getSnapshot().fields.mid).toBe("60000"));
    expect(ticket.display.getSnapshot().fields.price).toBe("57000");
    off();
    unmount();
  });

  it("退订后保留的陈 ctx 不进下单估算：回屏首帧前 mid 为空，首帧到了才接上（SIGLA-912）", async () => {
    const env = environment();
    const { result, rerender, unmount } = renderHook(
      ({ demand }) =>
        useOrderTicket({
          market: btcMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper: env.wrapper, initialProps: { demand: ACTIVE_MARKET_DATA_DEMAND } },
    );
    await waitFor(() => expect(env.sdk.activeKeys()).toContain("activeAssetCtx:BTC"));
    act(() => env.push("BTC", "58000"));
    await waitFor(() => expect(result.current.display.getSnapshot().fields.mid).toBe("58000"));

    rerender({ demand: IDLE_MARKET_DATA_DEMAND });
    await waitFor(() => expect(env.sdk.activeKeys()).toEqual([]));
    rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
    await waitFor(() => expect(env.sdk.activeKeys()).toContain("activeAssetCtx:BTC"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    expect(result.current.display.getSnapshot().fields.mid).toBeUndefined();

    act(() => env.push("BTC", "60000"));
    await waitFor(() => expect(result.current.display.getSnapshot().fields.mid).toBe("60000"));
    unmount();
  });

  it("sheet 遮挡（只要数据）冻结展示但不撤订阅，恢复展示即发布遮挡期间收到的行情", async () => {
    const env = environment();
    const { result, rerender, unmount } = renderHook(
      ({ demand }) =>
        useOrderTicket({
          market: btcMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper: env.wrapper, initialProps: { demand: ACTIVE_MARKET_DATA_DEMAND } },
    );
    await waitFor(() => expect(env.sdk.activeKeys()).toContain("activeAssetCtx:BTC"));
    act(() => env.push("BTC", "58000"));
    await waitFor(() => expect(result.current.display.getSnapshot().fields.mid).toBe("58000"));
    const ticket = result.current;

    rerender({ demand: DATA_ONLY_MARKET_DATA_DEMAND });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(env.sdk.activeKeys()).toContain("activeAssetCtx:BTC");
    act(() => env.push("BTC", "59000"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    expect(ticket.display.getSnapshot().fields.mid).toBe("58000");

    rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
    await waitFor(() => expect(ticket.display.getSnapshot().fields.mid).toBe("59000"));
    expect(result.current).toBe(ticket);
    unmount();
  });

  it("sheet 开着时新建的票据（换币）也持有输入订阅，不等 sheet 关掉", async () => {
    const env = environment();
    const { unmount } = renderHook(
      () =>
        useOrderTicket({
          market: btcMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand: DATA_ONLY_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper: env.wrapper },
    );
    await waitFor(() => expect(env.sdk.activeKeys()).toContain("activeAssetCtx:BTC"));
    expect(env.sdk.activeKeys()).toContain("l2Book:BTC");
    unmount();
  });

  it("Scale 的裁决、footer 和预览复用阶梯，纯盘口更新不重新校验阶梯 tick", async () => {
    const env = environment();
    const { result } = renderHook(
      () =>
        useOrderTicket({
          market: btcMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper: env.wrapper },
    );
    await act(async () => {
      env.push("BTC", "58630");
      seedOrderDraft(
        {
          orderBasis: "size",
          tab: "scale",
          scaleStartPrice: "57000",
          scaleEndPrice: "58000",
          scaleTotalOrders: "4",
          scaleSizeSkew: "1",
          sizeInput: "0.01",
        },
        btcMarket.coin,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    const ladder = result.current.display.getSnapshot().fields.scalePreview?.ladder;
    expect(ladder?.valid).toBe(true);
    const validate = vi.spyOn(btcMarket, "isValidPriceTick");
    try {
      await act(async () => {
        env.sdk.push(
          "l2Book",
          { coin: "BTC" },
          {
            coin: "BTC",
            time: 7,
            levels: [[{ px: "58629", sz: "2", n: 1 }], [{ px: "58631", sz: "3", n: 1 }]],
          },
        );
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      expect(result.current.display.getSnapshot().fields.scalePreview?.ladder).toBe(ladder);
      expect(validate).not.toHaveBeenCalled();
    } finally {
      validate.mockRestore();
    }
  });

  it("完整盘口更新只重绘相关估算消费者，重复结果不发布", async () => {
    seedOrderDraft({ price: "58000", sizeInput: "0.01" }, btcMarket.coin);
    const env = environment();
    const { result } = renderHook(
      () =>
        useOrderTicket({
          market: btcMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper: env.wrapper },
    );
    await act(async () => {
      env.push("BTC", "58630");
      seedOrderDraft(
        { orderBasis: "size", tab: "market", price: "58000", sizeInput: "0.01" },
        btcMarket.coin,
      );
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    const ticket = result.current;
    const renders = { price: 0, size: 0, slippage: 0 };
    function Price() {
      const price = useOrderTicketSelection(ticket, (view) => view.fields.price);
      renders.price += 1;
      return <input aria-label="price" value={price} readOnly />;
    }
    function Size() {
      const size = useOrderTicketSelection(ticket, (view) => view.fields.sizeInput);
      renders.size += 1;
      return <input aria-label="size" value={size} readOnly />;
    }
    function Slippage() {
      const cell = useOrderTicketSelection(ticket, (view) => view.buy.footer.slippage);
      renders.slippage += 1;
      return <output>{cell.kind === "value" ? cell.value.toFixed() : cell.kind}</output>;
    }
    render(
      <>
        <Price />
        <Size />
        <Slippage />
      </>,
    );
    const before = { ...renders };
    const pushBook = async (time: number) =>
      act(async () => {
        env.sdk.push(
          "l2Book",
          { coin: "BTC" },
          {
            coin: "BTC",
            time,
            levels: [[{ px: "58629", sz: "1", n: 1 }], [{ px: "58631", sz: "1", n: 1 }]],
          },
        );
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
    await pushBook(2);
    expect(renders.price).toBe(before.price);
    expect(renders.size).toBe(before.size);
    expect(renders.slippage).toBeGreaterThan(before.slippage);
    const seen = vi.fn();
    const unsubscribe = ticket.display.subscribe(seen);
    const snapshot = ticket.display.getSnapshot();
    await pushBook(3);
    expect(ticket.display.getSnapshot()).toBe(snapshot);
    expect(seen).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("盘口更新保留无关容量与订单能力引用，多个读取共享同份成品结果", async () => {
    seedOrderDraft({ price: "58000", sizeInput: "0.01" }, btcMarket.coin);
    const env = environment();
    const { result } = renderHook(
      () =>
        useOrderTicket({
          market: btcMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper: env.wrapper },
    );
    await act(async () => env.push("BTC", "58630"));
    await act(async () => {
      result.current.dispatch({ type: "enterPrice", value: "58000" });
    });
    const before = result.current.display.getSnapshot().fields;
    await act(async () => {
      env.sdk.push(
        "l2Book",
        { coin: "BTC" },
        {
          coin: "BTC",
          time: 2,
          levels: [[{ px: "58629", sz: "1", n: 1 }], [{ px: "58631", sz: "1", n: 1 }]],
        },
      );
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(result.current.display.getSnapshot().fields.available).toBe(before.available);
    expect(result.current.display.getSnapshot().fields.capabilities).toBe(before.capabilities);
    expect(result.current.display.getSnapshot().fields.price).toBe("58000");
  });

  it("新 market 首帧不继承旧草稿，接收行情后初始化限价，未填数量不写出", async () => {
    seedOrderDraft({ price: "2400", sizeInput: "0.02" }, ethMarket.coin);
    const env = environment();
    const rendered: Array<{ price: string; sizeInput: string }> = [];
    const { result, unmount } = renderHook(
      () => {
        const ticket = useOrderTicket({
          market: btcMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        });
        rendered.push(ticket.display.getSnapshot().fields);
        return ticket;
      },
      { wrapper: env.wrapper },
    );
    expect(rendered[0]).toMatchObject({ price: "", sizeInput: "" });
    expect(result.current.display.getSnapshot().fields).toMatchObject({ price: "", sizeInput: "" });
    await act(async () => env.push("BTC", "70000"));
    await waitFor(() => expect(result.current.display.getSnapshot().fields.price).toBe("70000"));
    expect(result.current.display.getSnapshot().buy.canSubmit).toBe(false);
    await act(async () => result.current.submit("buy"));
    expect(orderDraftTestDriver.read()).toMatchObject({ price: "70000", sizeInput: "" });
    expect(env.writes).not.toHaveBeenCalled();
    unmount();
    env.query.clear();
  });

  it("保留的隐藏导航实例不能抢占当前 controller；真实返回才交接所有权", async () => {
    const env = environment();
    const { result, rerender } = renderHook(
      ({ firstVisible }) => ({
        first: useOrderTicket({
          market: btcMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand: firstVisible ? ACTIVE_MARKET_DATA_DEMAND : IDLE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
        second: useOrderTicket({
          market: ethMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand: firstVisible ? IDLE_MARKET_DATA_DEMAND : ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      }),
      { wrapper: env.wrapper, initialProps: { firstVisible: true } },
    );
    await act(async () => env.push("BTC", "60000"));
    act(() => result.current.first.dispatch({ type: "enterPrice", value: "58000" }));
    expect(result.current.first.display.getSnapshot().fields.price).toBe("58000");
    const old = result.current.first;
    rerender({ firstVisible: false });
    await act(async () => env.push("ETH", "2400"));
    act(() => result.current.second.dispatch({ type: "enterPrice", value: "2300" }));
    expect(result.current.second.display.getSnapshot().fields.price).toBe("2300");
    act(() => old.dispatch({ type: "enterPrice", value: "11111" }));
    expect(result.current.second.display.getSnapshot().fields.price).toBe("2300");
    rerender({ firstVisible: true });
    await act(async () => env.push("BTC", "61000"));
    act(() => result.current.first.dispatch({ type: "enterPrice", value: "59000" }));
    expect(result.current.first.display.getSnapshot().fields.price).toBe("59000");
  });

  it("A→B→A 不恢复旧草稿，旧 controller 的回调不能改写新实例", async () => {
    const env = environment();
    const { result, rerender, unmount } = renderHook(
      ({ market }) =>
        useOrderTicket({
          market,
          address: undefined,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper: env.wrapper, initialProps: { market: ethMarket } },
    );
    await act(async () => env.push("ETH", "2400"));
    act(() => result.current.dispatch({ type: "enterSize", value: "0.02" }));
    expect(result.current.display.getSnapshot().fields).toMatchObject({
      price: "2400",
      sizeInput: "0.02",
    });
    const old = result.current;
    rerender({ market: btcMarket });
    await act(async () => env.push("BTC", "70000"));
    expect(result.current.display.getSnapshot().fields).toMatchObject({
      price: "70000",
      sizeInput: "",
    });
    act(() => old.dispatch({ type: "enterPrice", value: "1234" }));
    expect(result.current.display.getSnapshot().fields.price).toBe("70000");
    rerender({ market: ethMarket });
    expect(result.current.display.getSnapshot().fields).toMatchObject({ price: "", sizeInput: "" });
    unmount();
    env.query.clear();
  });
});

describe("useOrderTicket 跨市场 Chase 全局上限（SIGLA-967）", () => {
  /** 本市场 runner 只需交出会话快照；会话落在 ETH，避免与 BTC 下单撞同侧去重。 */
  function ownRunner(activeCount: number): ChaseRunner<PerpMarket> {
    const sessions = Array.from(
      { length: activeCount },
      () => ({ status: "active", side: "buy", market: ethMarket }) as ChaseSession<PerpMarket>,
    );
    return {
      subscribe: () => () => undefined,
      sessionsSnapshot: () => sessions,
    } as unknown as ChaseRunner<PerpMarket>;
  }

  async function chaseLimitRaised(own: number, other: number): Promise<boolean> {
    const env = environment();
    const runner = ownRunner(own);
    const readOther = () => other;
    const { result, unmount } = renderHook(
      () =>
        useOrderTicket({
          market: btcMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readOther,
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <env.wrapper>
            <ChaseRunnerContext value={runner}>{children}</ChaseRunnerContext>
          </env.wrapper>
        ),
      },
    );
    await act(async () => {
      env.push("BTC", "60000");
      seedOrderDraft({ orderBasis: "size", tab: "chase", sizeInput: "0.001" }, btcMarket.coin);
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    const raised = result.current.display
      .getSnapshot()
      .buy.formFeedback.some((issue) => issue.code === "chaseActiveLimit");
    unmount();
    env.query.clear();
    return raised;
  }

  it.each([1, 3, 5])(
    "其他市场已有 %i 条活跃 Chase：本市场第 (5−N+1) 条被拦，第 (5−N) 条之前放行",
    async (other) => {
      expect(await chaseLimitRaised(5 - other, other)).toBe(true);
      if (other < 5) expect(await chaseLimitRaised(4 - other, other)).toBe(false);
    },
  );
});

describe("useOrderTicket HIP-3 持仓（SIGLA-1310）", () => {
  const xyzMarket = new PerpMarket({
    coin: "xyz:TSLA",
    assetIndex: 100001,
    perpDex: "xyz",
    szDecimals: 3,
    maxLeverage: 10,
    onlyIsolated: false,
    isDelisted: false,
  });

  function assetPosition(coin: string, szi: string) {
    return {
      type: "oneWay",
      position: {
        coin,
        szi,
        leverage: { type: "cross", value: 10 },
        entryPx: "378.48",
        positionValue: "200",
        unrealizedPnl: "0",
        returnOnEquity: "0",
        liquidationPx: null,
        marginUsed: "20",
        maxLeverage: 10,
        cumFunding: { allTime: "0", sinceOpen: "0", sinceChange: "0" },
      },
    };
  }
  function dexState(assetPositions: ReadonlyArray<ReturnType<typeof assetPosition>>) {
    return {
      marginSummary: {
        accountValue: "1000",
        totalNtlPos: "200",
        totalRawUsd: "0",
        totalMarginUsed: "20",
      },
      crossMarginSummary: {
        accountValue: "1000",
        totalNtlPos: "200",
        totalRawUsd: "0",
        totalMarginUsed: "20",
      },
      crossMaintenanceMarginUsed: "5",
      withdrawable: "980",
      assetPositions,
      time: 1,
    };
  }

  it("主 DEX 账户无仓、xyz 有仓：Current Position 取自全 DEX 持仓读模型，Reduce Only 上限随之放行", async () => {
    const env = environment();
    const { result, unmount } = renderHook(
      () =>
        useOrderTicket({
          market: xyzMarket,
          address: account.address,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper: env.wrapper },
    );
    act(() => {
      seedOrderDraft({ tab: "market", side: "sell", reduceOnly: true }, xyzMarket.coin);
      env.sdk.push(
        "allDexsClearinghouseState",
        { user: account.address },
        {
          user: account.address,
          clearinghouseStates: [
            ["", dexState([])],
            ["xyz", dexState([assetPosition("xyz:TSLA", "0.04")])],
          ],
        },
      );
    });

    await waitFor(() =>
      expect(result.current.display.getSnapshot().fields.position?.coin).toBe("xyz:TSLA"),
    );
    const snapshot = result.current.display.getSnapshot();
    expect(snapshot.fields.position?.signedSize.toFixed()).toBe("0.04");
    // Reduce Only Too Large 不再误拦：上限随该 HIP-3 仓位放到 0.04，不是查无仓的 0。
    expect(snapshot.sell.maxSize.toFixed()).toBe("0.04");
    unmount();
    env.query.clear();
  });

  it("主 DEX 市场不受影响：零回归，position 继续只认主 DEX 的 clearinghouseState 推送", async () => {
    const env = environment();
    const { result, unmount } = renderHook(
      () =>
        useOrderTicket({
          market: btcMarket,
          address: account.address,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper: env.wrapper },
    );
    act(() => {
      seedOrderDraft({ tab: "market", side: "sell", reduceOnly: true }, btcMarket.coin);
      env.push("BTC", "50000");
      env.sdk.push(
        "clearinghouseState",
        { user: account.address },
        { user: account.address, clearinghouseState: dexState([assetPosition("BTC", "0.01")]) },
      );
    });

    await waitFor(() =>
      expect(result.current.display.getSnapshot().fields.position?.coin).toBe("BTC"),
    );
    expect(result.current.display.getSnapshot().sell.maxSize.toFixed()).toBe("0.01");
    unmount();
    env.query.clear();
  });
});
