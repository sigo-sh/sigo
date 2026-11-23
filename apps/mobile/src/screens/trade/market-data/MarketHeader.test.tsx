import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { perpsRuntimeSlot, type AssetCtx } from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket, type TestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot, type SpotTokenMetadata } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import { MarketHeader } from "./MarketHeader";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/**
 * fake perps runtime 的摆设：抵押 token index（按 dex）与逐 coin ctx，真 hook 读它们。
 * `multiverseDown` = perp multiverse 读失败（抵押 token 解析不到，同原先 index 为 undefined）。
 */
const seed: {
  collateralIndex: number | undefined;
  multiverseDown: boolean;
  ctx: AssetCtx | undefined;
} = { collateralIndex: undefined, multiverseDown: false, ctx: undefined };
let perps: TestPerpsRuntime;

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
// 看图键的 candles 字形走 NavIcons 的 react-native-svg 自绘件，vitest 下 import 即语法错（未走 RN 转译链）。
vi.mock("react-native-svg", () => ({
  default: "Svg",
  Circle: "Circle",
  Path: "Path",
  Rect: "Rect",
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => `${text}${part}${String(values[index] ?? "")}`, ""),
  }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));
// HIP-3 抵押币符号经真 `useSpotMarkets` 读 spot 元数据：fake runtime 摆两枚 token。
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
vi.mock("../../../ui", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    Icon: "Ionicons",
    // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
    ...(await vi.importActual<typeof import("../../../ui/foundation/toneClass")>(
      "../../../ui/foundation/toneClass",
    )),
    ...(await vi.importActual<typeof import("../../../ui/trading/signed-text/SignedText")>(
      "../../../ui/trading/signed-text/SignedText",
    )),
    Tag: ({ children, tone }: { children?: ReactNode; tone?: string }) =>
      React.createElement("Text", { testID: "market-type-tag", tone }, children),
    IconButton: ({
      name,
      onPress,
      accessibilityLabel,
      testID,
    }: {
      name?: string;
      onPress?: () => void;
      accessibilityLabel?: string;
      testID?: string;
    }) =>
      React.createElement("IconButton", {
        name,
        onPress,
        accessibilityLabel,
        accessibilityRole: "button",
        testID,
      }),
  };
});
const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

function textContent(instance: TestInstance): string {
  return instance.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}

function queryByText(container: TestInstance, text: string): TestInstance[] {
  return container.queryAll((element) => textContent(element) === text);
}

function getButtonByLabel(container: TestInstance, label: string): TestInstance {
  const matches = container.queryAll(
    (element) =>
      element.props.accessibilityRole === "button" && element.props.accessibilityLabel === label,
  );
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing button: ${label}`);
  return match;
}

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

async function renderHeader({
  target = market,
  onPicker = () => undefined,
  onSettings = () => undefined,
}: {
  target?: PerpMarket;
  onPicker?: () => void;
  onSettings?: () => void;
} = {}) {
  perps = createTestPerpsRuntime({
    markets: [{ coin: target.coin, perpDex: target.perpDex }],
    collateralTokens:
      seed.collateralIndex === undefined ? {} : { [target.perpDex ?? ""]: seed.collateralIndex },
    assetCtxs: seed.ctx === undefined ? {} : { [target.coin]: seed.ctx },
    ...(seed.multiverseDown ? { marketsError: new Error("multiverse down") } : {}),
  });
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(spotRuntimeSlot, createTestSpotRuntime({ tokens: SPOT_TOKENS })),
            bindRuntime(perpsRuntimeSlot, perps),
          ]}
        >
          <MarketHeader
            market={target}
            onPicker={onPicker}
            onChart={() => undefined}
            onSettings={onSettings}
          />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 订阅在微任务里建立，ctx feed 按 rAF 合帧：等过一帧再断言。
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
  return renderer;
}

describe("MarketHeader", () => {
  beforeEach(() => {
    seed.collateralIndex = undefined;
    seed.multiverseDown = false;
    seed.ctx = undefined;
  });

  it.each([
    ["xyz:TSLA", "xyz", 0, "TSLA-USDC", 10],
    ["ez:ETH", "ez", 1452, "ETH-EZSUSD", 20],
    ["ez:ETH", "ez", undefined, "ETH", 20],
  ] as const)(
    "HIP-3 %s 头部显示抵押币、dex pill 与真实最大杠杆",
    async (coin, perpDex, index, name, maxLeverage) => {
      seed.collateralIndex = index;
      seed.multiverseDown = index === undefined;
      const onPicker = vi.fn();
      const target = new PerpMarket({
        coin,
        perpDex,
        assetIndex: 100000,
        szDecimals: 3,
        maxLeverage,
        onlyIsolated: true,
        isDelisted: false,
      });
      const renderer = await renderHeader({ target, onPicker });
      // spot 元数据异步到达后抵押币符号才落定。
      await vi.waitFor(async () => {
        await act(async () => undefined);
        expect(textContent(getByTestId(renderer.container, "trade-active-market"))).toBe(name);
      });
      expect(textContent(getByTestId(renderer.container, "market-dex-badge"))).toBe(perpDex);
      expect(textContent(getByTestId(renderer.container, "market-max-leverage"))).toBe(
        `${maxLeverage}x`,
      );
      await act(async () => getButtonByLabel(renderer.container, name).props.onPress());
      expect(onPicker).toHaveBeenCalledOnce();
      expect(target.coin).toBe(coin);
      await act(async () => renderer.unmount());
    },
  );

  it("Ticker 未就绪时不显示伪造零值", async () => {
    const renderer = await renderHeader();

    expect(textContent(getByTestId(renderer.container, "market-24h-change"))).toBe("—");
    expect(queryByText(renderer.container, "$0")).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("24h Change 固定使用 Mark-vs-prevDay，且头部不再渲染最新价", async () => {
    seed.ctx = {
      dayNtlVlm: "1234567.9",
      funding: "0.0000125",
      openInterest: "1234.56789",
      prevDayPx: "60000",
      markPx: "61500",
      midPx: "61498",
      oraclePx: "61490",
      premium: "0",
    };
    const renderer = await renderHeader();

    const change = getByTestId(renderer.container, "market-24h-change");
    expect(textContent(change)).toBe("+1,500 / +2.50%");
    expect(change.props.className).toContain("text-long");
    // 最新价按设计稿迁到订单簿中缝，头部不留任何价格格。
    expect(
      renderer.container.queryAll((element) => element.props.testID === "market-last-price"),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("市场名后跟类型 Tag（稿里的 `Perps` 徽标），且不再渲染币 logo", async () => {
    const renderer = await renderHeader();

    const tag = getByTestId(renderer.container, "market-type-tag");
    expect(textContent(tag)).toBe("Perps");
    expect(tag.props.tone).toBe("neutral");
    expect(textContent(getByTestId(renderer.container, "trade-active-market"))).toBe("BTC-USDC");
    expect(
      renderer.container.queryAll((element) => element.props.testID === "market-max-leverage"),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  // 稿 screen-trade.jsx:586-588 的第三档：HIP-3 市场印 `HIP-3` 且走 accent 色（SIGLA-690）。
  it("HIP-3 市场的类型 Tag 印 `HIP-3` 并走 accent 色", async () => {
    const renderer = await renderHeader({
      target: new PerpMarket({
        coin: "xyz:GOLD",
        assetIndex: 110_000,
        szDecimals: 3,
        maxLeverage: 10,
        onlyIsolated: false,
        isDelisted: false,
        perpDex: "xyz",
      }),
    });

    const tag = getByTestId(renderer.container, "market-type-tag");
    expect(textContent(tag)).toBe("HIP-3");
    expect(tag.props.tone).toBe("accent");

    await act(async () => renderer.unmount());
  });

  // 判据是 `PerpMarket.isMainDex`（= `perpDex === null`），不是任何静态 dex 名单：
  // mainnet 实测 10 个 builder DEX，picker 的 ctx 取数集合（可发现 Perp Dex）只是其子集，
  // 拿它当分类器会让 km / cash / flx / vntl / abcd 这几家继续错标成 `Perps`（SIGLA-690）。
  it("名单外 DEX 的 HIP-3 市场同样印 `HIP-3`", async () => {
    const renderer = await renderHeader({
      target: new PerpMarket({
        coin: "km:GOLD",
        assetIndex: 150_000,
        szDecimals: 3,
        maxLeverage: 10,
        onlyIsolated: false,
        isDelisted: false,
        perpDex: "km",
      }),
    });

    expect(textContent(getByTestId(renderer.container, "market-type-tag"))).toBe("HIP-3");

    await act(async () => renderer.unmount());
  });

  it("markPx 改变时同时更新绝对差、比率与颜色", async () => {
    seed.ctx = {
      dayNtlVlm: "1234567.9",
      funding: "0.0000125",
      openInterest: "1234.56789",
      prevDayPx: "60000",
      markPx: "58800",
      midPx: "58800",
      oraclePx: "58800",
      premium: "0",
    };
    const renderer = await renderHeader();

    const change = getByTestId(renderer.container, "market-24h-change");
    expect(textContent(change)).toBe("-1,200 / -2.00%");
    expect(change.props.className).toContain("text-short");

    await act(async () => renderer.unmount());
  });

  it("统计行已按设计稿去掉：Ticker 就绪也不渲染任何统计格与倒计时", async () => {
    seed.ctx = {
      dayNtlVlm: "1234567.9",
      funding: "0.0000125",
      openInterest: "1234.56789",
      prevDayPx: "100",
      markPx: "100.1",
      midPx: "100",
      oraclePx: "100",
      premium: "0",
    };
    const renderer = await renderHeader();

    expect(
      renderer.container.queryAll((element) =>
        String(element.props.testID).startsWith("market-stat-"),
      ),
    ).toHaveLength(0);
    expect(queryByText(renderer.container, "$1.23M")).toHaveLength(0);
    expect(queryByText(renderer.container, "$123.6K")).toHaveLength(0);
    expect(queryByText(renderer.container, "00:12:34")).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  // 市场类型 tabs 归 TradeScreen（屏级 chrome），头部只管不要凭空多出 HIP3 档。
  it("头部不自带市场类型 tabs，也不新增 HIP3 档", async () => {
    const renderer = await renderHeader();

    expect(
      renderer.container.queryAll((element) => element.props.testID === "trade-market-kind"),
    ).toHaveLength(0);
    expect(queryByText(renderer.container, "HIP3")).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("点击当前市场 trigger 时调用既有 picker 回调", async () => {
    const onPicker = vi.fn();
    const renderer = await renderHeader({ onPicker });

    await act(async () => getButtonByLabel(renderer.container, "BTC-USDC").props.onPress());

    expect(onPicker).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("HIP-3 行情订阅原样使用 canonical dex:coin", async () => {
    const renderer = await renderHeader({
      target: new PerpMarket({
        coin: "xyz:GOLD",
        assetIndex: 110_000,
        szDecimals: 3,
        maxLeverage: 10,
        onlyIsolated: false,
        isDelisted: false,
        perpDex: "xyz",
      }),
    });

    expect(perps.sdk.activeKeys()).toContain("activeAssetCtx:xyz:GOLD");
    await act(async () => renderer.unmount());
  });

  it("more 键按稿换成 `...` 字形，带可访问名称，按下只回调交易设置入口", async () => {
    const onSettings = vi.fn();
    const renderer = await renderHeader({ onSettings });

    const more = getByTestId(renderer.container, "trade-settings-trigger");
    expect(more.props).toMatchObject({
      name: "ellipsis-horizontal",
      accessibilityRole: "button",
      accessibilityLabel: "Trade settings",
    });
    await act(async () => more.props.onPress());
    expect(onSettings).toHaveBeenCalledOnce();

    await act(async () => renderer.unmount());
  });
});
