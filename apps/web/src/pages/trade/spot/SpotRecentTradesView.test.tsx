import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { type Address } from "@sigla/shared-kernel";
import { spotRuntimeSlot } from "@sigla/spot";
import {
  createTestSpotRuntime,
  selectSpotMarket,
  SpotMarket,
  type TestSpotRuntime,
} from "@sigla/spot/testing";

import { bindPlatformRuntime, platformRuntime } from "@/boot/platformRuntime";
import { render } from "@/platform/i18n/renderWithI18n.fixture";

import { SpotRecentTradesView } from "./SpotRecentTradesView";

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 107,
  wsCoin: "@107",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x7317beb7",
  isCanonical: false,
  isStrict: false,
});

const BUYER = "0x1111111111111111111111111111111111111111" satisfies Address;

const mocks = vi.hoisted(() => ({
  openTrader: vi.fn(),
}));

/** HL `recentTrades` wire 行（`side` B/A，`users` [买方, 卖方]）。 */
interface WireTrade {
  readonly px: string;
  readonly sz: string;
  readonly side: "B" | "A";
  readonly hash: string;
  readonly time: number;
  readonly tid: number;
  readonly users: readonly [string, string];
}

const NO_USERS: readonly [string, string] = ["", ""];
const TRADE: WireTrade = {
  px: "36",
  sz: "0.5",
  side: "B",
  hash: "0x1",
  time: 1,
  tid: 1,
  users: NO_USERS,
};

/** ctx 帧（mid 即盘口 / 成交价格精度的参照价）。 */
function ctxFrame(mid: string | null) {
  return {
    coin: "@107",
    markPx: "38",
    prevDayPx: "38",
    dayNtlVlm: "0",
    midPx: mid,
    circulatingSupply: "0",
  };
}

// 真 hook（活跃市场 / ctx mid / 成交 feed）跑在 fake spot runtime 上：成交种子走 `recentTrades` 读口。
function renderView(options: {
  readonly mid: string | null;
  readonly recentTrades: () => Promise<readonly WireTrade[]>;
}): { readonly runtime: TestSpotRuntime; readonly recentTrades: ReturnType<typeof vi.fn> } {
  const recentTrades = vi.fn(options.recentTrades);
  const runtime = createTestSpotRuntime({
    markets: [market],
    assetCtxs: [ctxFrame(options.mid)],
    info: { recentTrades },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [bindPlatformRuntime(), bindRuntime(spotRuntimeSlot, runtime)]}
      >
        <SpotRecentTradesView />
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
  return { runtime, recentTrades };
}

vi.mock("@/platform/routing/useOpenTrader", async () => {
  const { shortenAddress } = await import("@sigla/shared-kernel");
  return {
    useOpenTrader: () => mocks.openTrader,
    useTraderHref: () => (address: Address) => `/localized/traders/${address}`,
    useRecentTradeTraderLinks: () => ({
      getTraderHref: (address: Address) => `/localized/traders/${address}`,
      onOpenTrader: (address: Address) => {
        mocks.openTrader({ address });
      },
      formatTraderAddress: shortenAddress,
    }),
  };
});

describe("SpotRecentTradesView", () => {
  beforeEach(() => {
    selectSpotMarket("HYPE/USDC");
    mocks.openTrader.mockClear();
  });

  it("mid 到齐后首帧按 Spot 精度显示；未到齐时保留 failed / empty 与 Retry", async () => {
    // 成交已到、mid 未到：精度未定，整列按 loading 处理。
    const ready = renderView({ mid: null, recentTrades: () => Promise.resolve([TRADE]) });
    await waitFor(() => expect(ready.recentTrades).toHaveBeenCalled());
    expect(screen.getByRole("status").textContent).toBe("Loading");
    expect(screen.queryByTestId("recent-trade-row")).toBeNull();

    act(() => {
      ready.runtime.sdk.push(
        "activeSpotAssetCtx",
        { coin: "@107" },
        { coin: "@107", ctx: ctxFrame("38.125") },
      );
    });
    expect((await screen.findByTestId("recent-trade-price")).textContent).toBe("36.000");
    expect(screen.getByRole("columnheader", { name: "Size (HYPE)" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "View transaction" }).getAttribute("href")).toBe(
      platformRuntime.network.getExplorerTxUrl("0x1"),
    );
    cleanup();

    // 种子失败且无 WS 数据：failed + Retry（点击即重拉种子）。
    const failed = renderView({
      mid: null,
      recentTrades: () => Promise.reject(new Error("recentTrades down")),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(failed.recentTrades).toHaveBeenCalledTimes(2));
    cleanup();

    // 种子为空：empty，无 Retry。
    renderView({ mid: null, recentTrades: () => Promise.resolve([]) });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("No data yet"));
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("壳注入的 href 端口打开买方和卖方，畸形地址不进菜单", async () => {
    renderView({
      mid: "38.125",
      recentTrades: () =>
        Promise.resolve([
          {
            px: "36.10",
            sz: "0.50",
            side: "B",
            hash: "0x1",
            time: 1,
            tid: 1,
            users: [BUYER, "not-an-address"],
          },
        ]),
    });
    fireEvent.keyDown(await screen.findByRole("button", { name: "Open buyer or seller" }), {
      key: "Enter",
    });
    expect(screen.queryByRole("menuitem", { name: /Seller/ })).toBeNull();
    const buyer = screen.getByRole("menuitem", { name: "Buyer 0x1111…1111" });
    expect(buyer.tagName).toBe("A");
    expect(buyer.getAttribute("href")).toBe(`/localized/traders/${BUYER}`);
    fireEvent.click(buyer);
    expect(mocks.openTrader).toHaveBeenCalledWith({ address: BUYER });
  });
});
