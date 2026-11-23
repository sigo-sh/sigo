import { useLayoutEffect, type ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, useActiveMarket, usePerpsOrderBook } from "@sigla/perps";
import {
  activePerpMarketStore,
  createTestPerpsRuntime,
  PerpMarket,
  selectPerpMarket,
  type TestPerpsRuntime,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND, PUBLIC_FEED_GRACE_MS } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";
import { SpotRuntimeProvider, useSpotOrderBook } from "@sigla/spot";
import { selectSpotMarket, SpotMarket } from "@sigla/spot/testing";

import {
  PerpsOrderTicketProvider,
  useOptionalPerpsOrderTicketContext,
} from "./PerpsOrderTicketContext";
import { SpotOrderTicketProvider } from "./spot/SpotOrderTicketContext";

let book: ReturnType<typeof usePerpsOrderBook> | undefined;
let spotBook: ReturnType<typeof useSpotOrderBook> | undefined;
let ticket: ReturnType<typeof useOptionalPerpsOrderTicketContext> = null;
vi.mock("@sigla/trade-settings", () => ({ useMaxSlippageBps: () => 50 }));

const hype = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 1035,
  wsCoin: "@1035",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x01",
  isCanonical: false,
  isStrict: false,
});
const SPOT_META = {
  universe: [{ name: hype.wsCoin, tokens: [hype.tokenIdx, 0], index: hype.assetIndex }],
  tokens: [
    {
      name: "USDC",
      szDecimals: 8,
      weiDecimals: 8,
      index: 0,
      tokenId: "0x00",
      isCanonical: true,
      evmContract: null,
      fullName: null,
    },
    {
      name: "HYPE",
      szDecimals: hype.szDecimals,
      weiDecimals: 8,
      index: hype.tokenIdx,
      tokenId: hype.tokenId,
      isCanonical: false,
      evmContract: null,
      fullName: null,
    },
  ],
};

/**
 * spot / perp 元数据走 React Query（通知经 setTimeout 0 调度）：假时钟下推进 0ms 让活跃 spot / perp
 * 市场落定。
 */
async function settleMarkets(): Promise<void> {
  await act(async () => vi.advanceTimersByTimeAsync(0));
}

const ethFields = {
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
};
const eth = new PerpMarket(ethFields);
const btc = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

function SpotBook() {
  const current = useSpotOrderBook(hype, ACTIVE_MARKET_DATA_DEMAND);
  useLayoutEffect(() => {
    spotBook = current;
  }, [current]);
  return null;
}
function PerpsBook() {
  const currentBook = usePerpsOrderBook(useActiveMarket(), ACTIVE_MARKET_DATA_DEMAND);
  const currentTicket = useOptionalPerpsOrderTicketContext();
  useLayoutEffect(() => {
    book = currentBook;
    ticket = currentTicket;
  }, [currentBook, currentTicket]);
  return null;
}

const emptyL2Book = async () => ({ coin: "ETH", time: 1, levels: [[], []] });

function environment() {
  const sdk = new FakeSubscriptionClient();
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // perps 走 fake runtime（与 spot 共用同一个 WS 替身 `sdk`）：活跃 perp 市场经真 `useActiveMarket`
  // 从 ETH / BTC 两个市场解析，费率 / Chase 计数读真 hook（未连接会话 = 空）。
  const perps: TestPerpsRuntime = createTestPerpsRuntime({
    sdk,
    markets: [btc, eth],
    info: { l2Book: emptyL2Book },
    publicFeedGraceMs: PUBLIC_FEED_GRACE_MS,
  });
  const deps = {
    infoClient: {
      l2Book: emptyL2Book,
      // 活跃 spot 市场走真 `useActiveSpotMarket`：spot meta 只摆 HYPE/USDC 一个 pair（= `hype` 夹具）。
      spotMetaAndAssetCtxs: async () => [SPOT_META, []],
    } as unknown as InfoClient,
    ...sdk.realtime(),
    network: "testnet" as const,
    publicFeedGraceMs: PUBLIC_FEED_GRACE_MS,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  // 未连接会话（真 useMasterAddress 回 undefined）；TestAccountProvider 顺带绑测试 platform runtime。
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={query}>
      <TestAccountProvider account={null}>
        <RuntimeRegistryProvider create={() => [bindRuntime(perpsRuntimeSlot, perps)]}>
          <SpotRuntimeProvider deps={deps}>{children}</SpotRuntimeProvider>
        </RuntimeRegistryProvider>
      </TestAccountProvider>
    </QueryClientProvider>
  );
  const surface = (kind: "spot" | "perp") => (
    <PerpsOrderTicketProvider active={kind === "perp"}>
      <SpotOrderTicketProvider active={kind === "spot"}>
        {kind === "spot" ? <SpotBook /> : <PerpsBook />}
      </SpotOrderTicketProvider>
    </PerpsOrderTicketProvider>
  );
  return { sdk, perps, wrapper, surface, query };
}

beforeEach(() => {
  selectSpotMarket(hype.wsCoin);
});

afterEach(async () => {
  cleanup();
  await act(async () => Promise.resolve());
  activePerpMarketStore.setState({ coin: null, intent: "push" });
  vi.clearAllTimers();
  vi.useRealTimers();
  book = undefined;
  spotBook = undefined;
  ticket = null;
});

it.each([
  ["Spot→Perps", "spot", eth, "perp", eth, "@1035"],
  ["Perps→Spot", "perp", eth, "spot", eth, "ETH"],
  ["Perps→Perps", "perp", eth, "perp", btc, "ETH"],
] as const)(
  "%s 离场后 full book、grouped book 与 BBO 全部释放",
  async (_name, from, first, to, next, oldCoin) => {
    vi.useFakeTimers();
    selectPerpMarket(first.coin);
    const env = environment();
    const view = render(env.surface(from), { wrapper: env.wrapper });
    await act(async () => Promise.resolve());
    await settleMarkets();
    expect(env.sdk.activeKeys()).toContain(`l2Book:${oldCoin}`);
    expect(env.sdk.activeKeys()).toContain(`bbo:${oldCoin}`);
    act(() =>
      env.sdk.pushRaw("l2", {
        s: {
          coin: oldCoin,
          time: 1,
          levels: [[{ px: "2400.1", sz: "1", n: 1 }], [{ px: "2400.2", sz: "1", n: 1 }]],
        },
      }),
    );
    await act(async () => vi.advanceTimersByTimeAsync(20));
    act(() => (from === "spot" ? spotBook : book)?.select("sig:2"));
    await act(async () => Promise.resolve());
    expect(env.sdk.activeKeys()).toContain(`l2:${oldCoin}:2`);

    await act(async () => {
      selectPerpMarket(next.coin);
      view.rerender(env.surface(to));
    });
    await settleMarkets();
    await act(async () => vi.advanceTimersByTimeAsync(PUBLIC_FEED_GRACE_MS + 1));
    expect(env.sdk.activeKeys()).not.toContain(`l2Book:${oldCoin}`);
    expect(env.sdk.activeKeys()).not.toContain(`bbo:${oldCoin}`);
    expect(env.sdk.activeKeys()).not.toContain(`l2:${oldCoin}:2`);
    expect(env.sdk.closed).toContain(`l2Book:${oldCoin}`);
    expect(env.sdk.closed).toContain(`bbo:${oldCoin}`);
    expect(env.sdk.closed).toContain(`l2:${oldCoin}:2`);
    env.query.clear();
  },
);

it("Limit/Market 编辑不重挂分组订阅，同身份市场刷新也保留分组租约", async () => {
  vi.useFakeTimers();
  selectPerpMarket(eth.coin);
  const env = environment();
  const view = render(env.surface("perp"), { wrapper: env.wrapper });
  await act(async () => Promise.resolve());
  await settleMarkets();
  const frame = {
    coin: "ETH",
    time: 1,
    levels: [[{ px: "2400.1", sz: "1", n: 1 }], [{ px: "2400.2", sz: "1", n: 1 }]],
  };
  act(() => env.sdk.pushRaw("l2", { s: frame }));
  await act(async () => vi.advanceTimersByTimeAsync(20));
  act(() => book?.select("sig:2"));
  await act(async () => Promise.resolve());
  expect(env.sdk.activeKeys()).toContain("l2:ETH:2");
  expect(env.sdk.activeKeys()).toContain("l2Book:ETH");
  act(() => {
    ticket?.ticket.dispatch({ type: "switchOrderType", orderType: "limit" });
    ticket?.ticket.dispatch({ type: "switchOrderType", orderType: "market" });
    ticket?.ticket.dispatch({ type: "switchOrderType", orderType: "limit" });
  });
  await act(async () => Promise.resolve());
  expect(env.sdk.closed).not.toContain("l2:ETH:2");
  expect(env.sdk.opened.filter((key) => key === "l2:ETH:2")).toHaveLength(1);
  // 同一 coin 的 metadata 重新到达（非身份字段变化 → 新 PerpMarket 实例）；身份未变，刷新不能制造
  // unsubscribe/resubscribe。
  const refreshed = createTestPerpsRuntime({
    markets: [btc, new PerpMarket({ ...ethFields, maxLeverage: 20 })],
  }).info.getPerpDexMultiverseDto();
  env.perps.info.getPerpDexMultiverseDto = () => refreshed;
  act(() => void env.query.refetchQueries());
  await settleMarkets();
  await act(async () => Promise.resolve());
  expect(ticket?.market.maxLeverage).toBe(20);
  view.rerender(env.surface("perp"));
  await act(async () => Promise.resolve());
  expect(env.sdk.closed).not.toContain("l2:ETH:2");
  expect(env.sdk.opened.filter((key) => key === "l2:ETH:2")).toHaveLength(1);
  act(() => book?.select("sig:4"));
  await act(async () => Promise.resolve());
  expect(env.sdk.activeKeys()).not.toContain("l2:ETH:2");
  expect(env.sdk.activeKeys()).toContain("l2:ETH:4");
  expect(env.sdk.activeKeys()).toContain("l2Book:ETH");
  env.query.clear();
});

it("默认full视图走l2，金融full慢源宽限期内仍原地续用", async () => {
  vi.useFakeTimers();
  selectPerpMarket(eth.coin);
  const env = environment();
  const view = render(env.surface("spot"), { wrapper: env.wrapper });
  await act(async () => Promise.resolve());
  await settleMarkets();
  expect(env.sdk.opened.filter((key) => key === "l2Book:@1035")).toHaveLength(1);
  view.rerender(env.surface("perp"));
  await act(async () => Promise.resolve());
  await act(async () => vi.advanceTimersByTimeAsync(PUBLIC_FEED_GRACE_MS / 2));
  view.rerender(env.surface("spot"));
  await act(async () => Promise.resolve());
  await act(async () => vi.advanceTimersByTimeAsync(PUBLIC_FEED_GRACE_MS));
  expect(env.sdk.closed).not.toContain("l2Book:@1035");
  expect(env.sdk.closed).not.toContain("bbo:@1035");
  expect(env.sdk.opened.filter((key) => key === "l2Book:@1035")).toHaveLength(1);
  env.query.clear();
});
