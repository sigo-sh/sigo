import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { perpsRuntimeSlot } from "@sigla/perps";
import {
  activePerpMarketStore,
  createTestPerpsRuntime,
  type TestPerpsRuntime,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { spotRuntimeSlot } from "@sigla/spot";
import {
  createTestSpotRuntime,
  selectSpotMarket,
  SpotMarket,
  type TestSpotRuntime,
} from "@sigla/spot/testing";

import { TradeDocumentTitle } from "./TradeDocumentTitle";

// perp 走真 hook：活跃市场经真 active store + fake perps runtime 的市场元数据解析，最新成交价来自 `trades` 帧。
const PERP_MARKETS = [
  { coin: "ETH", szDecimals: 4 },
  { coin: "BTC", szDecimals: 5 },
];
const trade = (coin: string, px: string) => [
  { coin, side: "B", px, sz: "1", hash: "0x0", time: 1, tid: 1 },
];

function perpWrapper(runtime: TestPerpsRuntime) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function PerpRuntimeWrapper({ children }: { readonly children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider create={() => [bindRuntime(perpsRuntimeSlot, runtime)]}>
          {children}
        </RuntimeRegistryProvider>
      </QueryClientProvider>
    );
  };
}

// spot 走真 hook：活跃市场经真 active store 解析，mid 来自 fake runtime 的 `activeSpotAssetCtx` 帧。
const HYPE = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 107,
  wsCoin: "@107",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
  isCanonical: false,
  isStrict: true,
});
const hypeCtx = (midPx: string | null) => ({
  coin: HYPE.wsCoin,
  markPx: "31.999",
  prevDayPx: "27.16",
  dayNtlVlm: "128429.51968",
  midPx,
  circulatingSupply: "1000000",
});

function spotWrapper(runtime: TestSpotRuntime) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function SpotRuntimeWrapper({ children }: { readonly children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider create={() => [bindRuntime(spotRuntimeSlot, runtime)]}>
          {children}
        </RuntimeRegistryProvider>
      </QueryClientProvider>
    );
  };
}

vi.mock("@/platform/i18n/localeStore", () => ({
  useLocaleLang: () => "en-US",
}));

describe("TradeDocumentTitle", () => {
  beforeEach(() => {
    document.title = "Sigla";
  });
  afterEach(() => {
    activePerpMarketStore.setState({ coin: null, intent: "push" });
  });

  it("perp 切币时用 URL 交易对护栏，绝不把旧币价格显示到新币标题", async () => {
    activePerpMarketStore.setState({ coin: "ETH", intent: "push" });
    const runtime = createTestPerpsRuntime({
      markets: PERP_MARKETS,
      frames: [{ method: "trades", params: { coin: "ETH" }, data: trade("ETH", "3125.49") }],
    });
    const view = render(<TradeDocumentTitle coin="ETH" kind="perp" />, {
      wrapper: perpWrapper(runtime),
    });
    // 真 formatOfficialPriceFormatted：5 位有效数字四舍五入（3125.49 → 3,125.5）。
    await waitFor(() => expect(document.title).toBe("$3,125.5 | ETH-USDC | Sigla"));

    // URL 已切 BTC、活跃市场仍是 ETH：不得沿用 ETH 价格。
    view.rerender(<TradeDocumentTitle coin="BTC" kind="perp" />);
    expect(document.title).toBe("BTC-USDC - Trade BTC Perpetual Futures | Sigla");

    // 活跃市场切到 BTC、BTC 尚无成交：仍是静态标题。
    act(() => {
      activePerpMarketStore.setState({ coin: "BTC", intent: "push" });
    });
    expect(document.title).toBe("BTC-USDC - Trade BTC Perpetual Futures | Sigla");

    act(() => {
      runtime.sdk.push("trades", { coin: "BTC" }, trade("BTC", "62533.9"));
    });
    await waitFor(() => expect(document.title).toBe("$62,534 | BTC-USDC | Sigla"));
    view.unmount();
  });

  it("spot 使用 mid price；缺失时回到静态标题，Outcome 不接管静态标题", async () => {
    selectSpotMarket("HYPE/USDC");
    const runtime = createTestSpotRuntime({ markets: [HYPE], assetCtxs: [hypeCtx("28.626")] });
    const view = render(<TradeDocumentTitle coin="HYPE/USDC" kind="spot" />, {
      wrapper: spotWrapper(runtime),
    });
    await waitFor(() => expect(document.title).toBe("$28.626 | HYPE/USDC | Sigla"));

    // 新一帧 ctx 不带 mid（实时帧驱动，无需重挂）：标题回到静态。
    act(() => {
      runtime.sdk.push(
        "activeSpotAssetCtx",
        { coin: HYPE.wsCoin },
        { coin: HYPE.wsCoin, ctx: hypeCtx(null) },
      );
    });
    await waitFor(() => expect(document.title).toBe("HYPE/USDC - Trade Spot | Sigla"));

    view.unmount();
    document.title = "Outcome market | Sigla";
    render(<TradeDocumentTitle coin="some-market-yes" kind="outcome" />);
    expect(document.title).toBe("Outcome market | Sigla");
  });
});
