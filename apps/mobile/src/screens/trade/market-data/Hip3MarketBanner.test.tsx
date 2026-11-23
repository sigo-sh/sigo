import { act } from "react";
import { Linking } from "react-native";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Storage } from "expo-sqlite/kv-store";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TEST_MASTER_ADDRESS, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { spotRuntimeSlot, type SpotTokenMetadata } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import { Hip3MarketBanner } from "./Hip3MarketBanner";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const mocks = vi.hoisted(() => ({
  index: undefined as number | undefined,
  viewer: null as Address | null,
  openURL: vi.fn(),
}));
vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/patterns/callout/Callout")),
  ...(await vi.importActual("../../../ui/primitives/icon-button/IconButton")),
}));
vi.mock("react-native", () => ({
  Text: "Text",
  View: "View",
  Pressable: "Pressable",
  Linking: { openURL: mocks.openURL },
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
// 抵押币符号经真 `useSpotMarkets` 读 spot 元数据：fake runtime 摆两枚 token。
function spotToken(index: number, name: string): SpotTokenMetadata {
  return {
    name,
    displayName: name,
    index,
    tokenId: `0x${index.toString(16).padStart(32, "0")}`,
    szDecimals: 2,
    weiDecimals: 8,
    evmContract: null,
    isHyperEvmNative: false,
  };
}
const SPOT_TOKENS = [spotToken(0, "USDC"), spotToken(1452, "EZSUSD")];
function market(coin: string, perpDex: string | null) {
  return new PerpMarket({
    coin,
    perpDex,
    assetIndex: 100000,
    szDecimals: 3,
    maxLeverage: 10,
    onlyIsolated: false,
    isDelisted: false,
  });
}
const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });
const views: ReturnType<typeof createRoot>[] = [];
async function paint(target: PerpMarket, waitForBanner = true) {
  const view = createRoot({ textComponentTypes: ["Text"] });
  views.push(view);
  await act(async () =>
    view.render(
      <I18nProvider i18n={i18n}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <RuntimeRegistryProvider
            create={() => [
              bindRuntime(spotRuntimeSlot, createTestSpotRuntime({ tokens: SPOT_TOKENS })),
              // 抵押 token index 经真 `usePerpCollateralTokenIndex` 读 perp multiverse：按 dex 摆。
              bindRuntime(
                perpsRuntimeSlot,
                createTestPerpsRuntime({
                  markets: [{ coin: target.coin, perpDex: target.perpDex }],
                  collateralTokens:
                    mocks.index === undefined ? {} : { [target.perpDex ?? ""]: mocks.index },
                }),
              ),
            ]}
          >
            {/* viewer = 会话 master 地址（null = 未连接），真 useMasterAddress 读它 */}
            <TestAccountProvider account={mocks.viewer}>
              <Hip3MarketBanner market={target} />
            </TestAccountProvider>
          </RuntimeRegistryProvider>
        </QueryClientProvider>
      </I18nProvider>,
    ),
  );
  if (waitForBanner && !target.isMainDex)
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(byID(view, "hip3-market-banner")).toHaveLength(1);
    });
  return view;
}
function textContent(node: TestInstance): string {
  return node.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}
function byID(view: ReturnType<typeof createRoot>, id: string) {
  return view.container.queryAll((node) => node.props.testID === id);
}
beforeEach(async () => {
  for (const key of await Storage.getAllKeys()) await Storage.removeItem(key);
  mocks.index = undefined;
  mocks.viewer = null;
  mocks.openURL.mockReset();
});
afterEach(async () => {
  for (const view of views.splice(0)) await act(async () => view.unmount());
  vi.restoreAllMocks();
});
describe("原生 HIP-3 风险提示", () => {
  it.each([
    [
      "xyz:TSLA",
      "xyz",
      0,
      "TSLA-USDC",
      "https://docs.trade.xyz/consolidated-resources/specification-index",
    ],
    ["ez:ETH", "ez", 1452, "ETH-EZSUSD", "https://www.google.com/search?q=ez"],
  ] as const)("%s 使用实际抵押币和正常外链", async (coin, dex, index, symbol, href) => {
    mocks.index = index;
    const view = await paint(market(coin, dex));
    const banner = byID(view, "hip3-market-banner")[0];
    if (!banner) throw new Error("missing banner");
    expect(textContent(banner)).toBe(
      `${symbol} is a perp market deployed independently by ${dex}. See ${dex}'s Docs for more details. Beware of low liquidity, high volatility, and increased liquidation risk.`,
    );
    const docs = view.container.queryAll((node) => node.props.accessibilityRole === "link")[0];
    if (!docs) throw new Error("missing Docs");
    await act(async () => docs.props.onPress());
    expect(Linking.openURL).toHaveBeenCalledWith(href);
  });
  it("主 DEX 不显示", async () => {
    expect(byID(await paint(market("ETH", null)), "hip3-market-banner")).toHaveLength(0);
  });
  it("关闭写入原生 KV，冷启不再显示，另一 coin 与 viewer 仍显示", async () => {
    const target = market("xyz:TSLA", "xyz");
    const first = await paint(target);
    const close = byID(first, "hip3-market-banner-dismiss")[0];
    if (!close) throw new Error("missing dismiss");
    await act(async () => close.props.onPress());
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(byID(first, "hip3-market-banner")).toHaveLength(0);
    });
    const restarted = await paint(target, false);
    expect(byID(restarted, "hip3-market-banner")).toHaveLength(0);
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(byID(restarted, "hip3-market-banner")).toHaveLength(0);
    });
    expect(byID(await paint(market("xyz:NVDA", "xyz")), "hip3-market-banner")).toHaveLength(1);
    mocks.viewer = TEST_MASTER_ADDRESS;
    expect(byID(await paint(target), "hip3-market-banner")).toHaveLength(1);
  });
  it("已关闭偏好慢读期间以及读完后都不闪回提示", async () => {
    let finishRead: (value: string | null) => void = () => undefined;
    vi.spyOn(Storage, "getItem").mockImplementation(
      () =>
        new Promise<string | null>((resolve) => {
          finishRead = resolve;
        }),
    );
    const view = await paint(market("xyz:TSLA", "xyz"), false);
    expect(byID(view, "hip3-market-banner")).toHaveLength(0);
    await act(async () => finishRead("true"));
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(byID(view, "hip3-market-banner")).toHaveLength(0);
    });
  });

  it("KV 失败仍可关闭", async () => {
    vi.spyOn(Storage, "getItem").mockRejectedValue(new Error("blocked"));
    vi.spyOn(Storage, "setItem").mockRejectedValue(new Error("blocked"));
    const view = await paint(market("xyz:TSLA", "xyz"));
    const close = byID(view, "hip3-market-banner-dismiss")[0];
    if (!close) throw new Error("missing dismiss");
    await act(async () => close.props.onPress());
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(byID(view, "hip3-market-banner")).toHaveLength(0);
    });
  });
});
