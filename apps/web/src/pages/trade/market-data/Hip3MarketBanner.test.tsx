// @vitest-environment jsdom
import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_MASTER_ADDRESS, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { activePerpMarketStore, createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { spotRuntimeSlot, type SpotTokenMetadata } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import {
  act,
  cleanup,
  fireEvent,
  render as renderI18n,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { Hip3MarketBanner } from "./Hip3MarketBanner";

const mocks = vi.hoisted(() => ({
  viewer: null as Address | null,
}));
// 活跃市场与 dex 抵押币 index 走真 useActiveMarket / usePerpCollateralTokenIndex：活跃 coin 摆进进程级
// store，市场元数据（主 DEX + xyz / ez 两个 HIP-3 dex 及其抵押 token index）摆在 fake perps runtime。
const PERP_MARKETS = [
  { coin: "ETH" },
  { coin: "xyz:TSLA", perpDex: "xyz" },
  { coin: "xyz:NVDA", perpDex: "xyz" },
  { coin: "ez:ETH", perpDex: "ez" },
];
const COLLATERAL_TOKENS = { "": 0, xyz: 0, ez: 1452 };
function selectCoin(coin: string | null): void {
  activePerpMarketStore.setState({ coin, intent: "push" });
}
/** 等 fake runtime 的市场元数据读回并落定（若干宏任务）。 */
async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
}
// dex 抵押币符号经真 `useSpotMarkets` 解析：fake runtime 摆两枚 spot token。
const spotToken = (index: number, name: string): SpotTokenMetadata => ({
  name,
  displayName: name,
  index,
  tokenId: `0x${index}`,
  szDecimals: 2,
  weiDecimals: 8,
  evmContract: null,
  isHyperEvmNative: false,
});
const SPOT_TOKENS = [spotToken(0, "USDC"), spotToken(1452, "EZSUSD")];
function paint(ui: ReactElement = <Hip3MarketBanner />) {
  return renderI18n(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(spotRuntimeSlot, createTestSpotRuntime({ tokens: SPOT_TOKENS })),
          bindRuntime(
            perpsRuntimeSlot,
            createTestPerpsRuntime({
              markets: PERP_MARKETS,
              collateralTokens: COLLATERAL_TOKENS,
            }),
          ),
        ]}
      >
        {/* viewer = 会话 master 地址（null = 未连接），真 useMasterAddress 读它 */}
        <TestAccountProvider account={mocks.viewer}>{ui}</TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  selectCoin(null);
});
beforeEach(() => {
  localStorage.clear();
  mocks.viewer = null;
});
describe("HIP-3 风险提示", () => {
  it.each([
    [
      "xyz:TSLA",
      "xyz",
      "TSLA-USDC",
      "https://docs.trade.xyz/consolidated-resources/specification-index",
    ],
    ["ez:ETH", "ez", "ETH-EZSUSD", "https://www.google.com/search?q=ez"],
  ] as const)("%s 文案与头部名一致、Docs 在新页打开", async (coin, dex, symbol, href) => {
    selectCoin(coin);
    paint();
    // 抵押币符号随 spot 元数据异步到达：等文案落定再比。
    await waitFor(() =>
      expect(screen.getByTestId("hip3-market-banner").textContent).toBe(
        `${symbol} is a perp market deployed independently by ${dex}. See ${dex}'s Docs for more details. Beware of low liquidity, high volatility, and increased liquidation risk.`,
      ),
    );
    expect(screen.getByRole("link", { name: "Docs" }).getAttribute("href")).toBe(href);
    expect(screen.getByRole("link", { name: "Docs" }).getAttribute("target")).toBe("_blank");
  });
  it("主 DEX 与未解析市场均不显示", async () => {
    paint();
    await settle();
    expect(screen.queryByTestId("hip3-market-banner")).toBeNull();
    cleanup();
    selectCoin("ETH");
    paint();
    await settle();
    expect(screen.queryByTestId("hip3-market-banner")).toBeNull();
  });
  it("关闭后重建会话仍关闭，其它 coin 与 viewer 不共享", async () => {
    selectCoin("xyz:TSLA");
    paint();
    await waitFor(() => expect(screen.getByTestId("hip3-market-banner")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByTestId("hip3-market-banner")).toBeNull());
    cleanup();
    paint();
    expect(screen.queryByTestId("hip3-market-banner")).toBeNull();
    // 市场元数据与偏好都落定后仍保持关闭。
    await settle();
    expect(screen.queryByTestId("hip3-market-banner")).toBeNull();
    cleanup();
    selectCoin("xyz:NVDA");
    paint();
    await waitFor(() => expect(screen.getByTestId("hip3-market-banner")).toBeTruthy());
    cleanup();
    selectCoin("xyz:TSLA");
    mocks.viewer = TEST_MASTER_ADDRESS;
    paint();
    await waitFor(() => expect(screen.getByTestId("hip3-market-banner")).toBeTruthy());
  });
  it("首次读取偏好时先不闪回提示", async () => {
    selectCoin("xyz:TSLA");
    paint();
    expect(screen.queryByTestId("hip3-market-banner")).toBeNull();
    await settle();
  });

  it("存储被禁仍能正常呈现与关闭", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    selectCoin("xyz:TSLA");
    paint();
    await waitFor(() => expect(screen.getByTestId("hip3-market-banner")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByTestId("hip3-market-banner")).toBeNull());
  });
});
