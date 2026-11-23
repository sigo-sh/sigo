// @vitest-environment jsdom
// 票据 Provider 跑真 `useActiveMarket` / `useOrderTicket`（fake perps runtime：ETH / BTC 两个市场，BTC 的
// ctx 摆 mid 70001.4）；活跃市场经真 active store 切换。
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import {
  perpsRuntimeSlot,
  useActiveMarket,
  useOrderTicketSelection,
  type AssetCtx,
} from "@sigla/perps";
import {
  activePerpMarketStore,
  createTestPerpsRuntime,
  PerpMarket,
  seedOrderDraft,
  selectPerpMarket,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import {
  PerpsOrderTicketProvider,
  useOptionalPerpsOrderTicketContext,
} from "./PerpsOrderTicketContext";

vi.mock("@sigla/trade-settings", () => ({ useMaxSlippageBps: () => 50 }));

const ethMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});
const btcMarket = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

function ctx(midPx: string): AssetCtx {
  return {
    markPx: midPx,
    prevDayPx: midPx,
    funding: "0",
    openInterest: "0",
    dayNtlVlm: "0",
    oraclePx: midPx,
    midPx,
    premium: null,
  };
}

let queryClient: QueryClient;

/** 订阅在微任务里建立、ctx 帧走 rAF 合帧、市场元数据走 React Query：等一拍宏任务（包在 act 里）再读。 */
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

// 未连接会话：真 useMasterAddress 回 undefined
function wrapper({ children }: { readonly children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(
            perpsRuntimeSlot,
            createTestPerpsRuntime({
              markets: [btcMarket, ethMarket],
              assetCtxs: { ETH: ctx("2400"), BTC: ctx("70001.4") },
            }),
          ),
        ]}
      >
        <TestAccountProvider account={null}>{children}</TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

function MarketFieldsProbe() {
  const value = useOptionalPerpsOrderTicketContext();
  const fields = useOrderTicketSelection(value?.ticket, (view) => ({
    price: view.fields.price,
    sizeInput: view.fields.sizeInput,
    tif: view.fields.tif,
    reduceOnly: view.fields.reduceOnly,
  }));
  return (
    <output data-testid="market-fields">{fields ? JSON.stringify(fields) : "unavailable"}</output>
  );
}

/** 记录每次渲染里「活跃市场」与「可见下单票所属市场」的配对（模拟 OrderBookView 的读法）。 */
function MarketPairingProbe({ renders }: { readonly renders: Array<[string, string | null]> }) {
  const active = useActiveMarket();
  const value = useOptionalPerpsOrderTicketContext();
  renders.push([active?.coin ?? "", value?.market.coin ?? null]);
  return null;
}

describe("PerpsOrderTicketProvider shared market transition contract", () => {
  beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    activePerpMarketStore.setState({ coin: ethMarket.coin, intent: "push" });
    seedOrderDraft(
      { tab: "limit", price: "2400", sizeInput: "0.02", tif: "Alo", reduceOnly: true },
      ethMarket.coin,
    );
  });

  afterEach(() => {
    // 先卸载再复位进程级 store，免得复位那一下打到仍挂着的订阅者。
    cleanup();
    activePerpMarketStore.setState({ coin: null, intent: "push" });
  });

  it("active market rerender 后通过公开 context 消费 shared 安全投影", async () => {
    const view = render(
      <PerpsOrderTicketProvider active>
        <MarketFieldsProbe />
      </PerpsOrderTicketProvider>,
      { wrapper },
    );
    await flush();
    expect(screen.getByTestId("market-fields").textContent).toBe(
      JSON.stringify({ price: "2400", sizeInput: "0.02", tif: "Alo", reduceOnly: true }),
    );

    await act(async () => {
      selectPerpMarket(btcMarket.coin);
      view.rerender(
        <PerpsOrderTicketProvider active>
          <MarketFieldsProbe />
        </PerpsOrderTicketProvider>,
      );
    });
    await flush();
    expect(screen.getByTestId("market-fields").textContent).toBe(
      JSON.stringify({ price: "70001", sizeInput: "", tif: "Alo", reduceOnly: true }),
    );
  });

  // SIGLA-1236：切 coin 那一帧下单票还没重新发布（publish 在 layout effect），旧票（kPEPE
  // 1e-6 量级 BBO）被配上新市场（ETH）的 formatter → Spread 截成 0 抛 RangeError、整页崩。
  it("切 coin 的任一渲染都不会把上一个市场的下单票配给新活跃市场", async () => {
    const renders: Array<[string, string | null]> = [];
    const view = render(
      <PerpsOrderTicketProvider active>
        <MarketPairingProbe renders={renders} />
      </PerpsOrderTicketProvider>,
      { wrapper },
    );
    await flush();
    expect(renders.at(-1)).toEqual(["ETH", "ETH"]);

    await act(async () => {
      selectPerpMarket(btcMarket.coin);
      view.rerender(
        <PerpsOrderTicketProvider active>
          <MarketPairingProbe renders={renders} />
        </PerpsOrderTicketProvider>,
      );
    });
    await flush();

    const torn = renders.filter(([active, ticket]) => ticket !== null && ticket !== active);
    expect(torn).toEqual([]);
    expect(renders.at(-1)).toEqual(["BTC", "BTC"]);
  });
});
