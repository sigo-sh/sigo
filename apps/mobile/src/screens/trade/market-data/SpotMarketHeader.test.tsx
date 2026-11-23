import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { connectionTerminatedError, createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime, SpotMarket } from "@sigla/spot/testing";

import { SpotMarketHeader } from "./SpotMarketHeader";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
// 共用头部间接引到 NavIcons 的 react-native-svg 自绘件，vitest 下 import 即语法错（未走 RN 转译链）。
vi.mock("react-native-svg", () => ({
  default: "Svg",
  Circle: "Circle",
  Path: "Path",
  Rect: "Rect",
}));
vi.mock("@lingui/core/macro", () => ({ msg: (descriptor: unknown) => descriptor }));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { readonly children: ReactNode }) => children,
  useLingui: () => {
    const translate = (descriptor: unknown): string => {
      if (typeof descriptor === "string") return descriptor;
      if (Array.isArray(descriptor)) return descriptor.join("");
      if (
        typeof descriptor === "object" &&
        descriptor !== null &&
        "message" in descriptor &&
        typeof descriptor.message === "string"
      ) {
        return descriptor.message;
      }
      return "";
    };
    return { i18n: { _: translate }, t: translate };
  },
}));
vi.mock("@lingui/react", () => ({
  Trans: ({ message }: { readonly message?: string }) => message ?? null,
  useLingui: () => {
    const translate = (descriptor: string | { readonly id: string; readonly message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
    return { _: translate, i18n: { _: translate } };
  },
}));
// 行情 ticker 走真 `useSpotTicker`：fake runtime 推一帧 ctx（Mark 4.59 对 prevDay 4.5 ⇒ +0.09 / +2%）。
const ASSET_CTX = {
  coin: "@107",
  markPx: "4.59",
  prevDayPx: "4.5",
  dayNtlVlm: "123456",
  midPx: "4.59",
  circulatingSupply: "215000",
};
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ mutedForeground: "gray" }),
}));
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../../ui/foundation/toneClass")>(
    "../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../ui/trading/signed-text/SignedText")>(
    "../../../ui/trading/signed-text/SignedText",
  )),
  Tag: ({ children, tone }: { readonly children?: ReactNode; readonly tone?: string }) =>
    createElement("Text", { testID: "market-type-tag", tone }, children),
  IconButton: "IconButton",
}));
const market = new SpotMarket({
  name: "HYPE",
  quote: "USDC",
  tokenIdx: 150,
  quoteTokenIdx: 0,
  assetIndex: 107,
  wsCoin: "@107",
  szDecimals: 2,
  tokenId: "0x01",
  isCanonical: false,
  isStrict: true,
});

function textContent(node: TestInstance): string {
  return node.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join(" ");
}

async function renderHeader(callbacks: { readonly onChart?: () => void } = {}) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });

  await act(async () =>
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(spotRuntimeSlot, createTestSpotRuntime({ assetCtxs: [ASSET_CTX] })),
          ]}
        >
          <SpotMarketHeader
            market={market}
            onPicker={vi.fn()}
            onChart={callbacks.onChart ?? vi.fn()}
            onSettings={vi.fn()}
          />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // ctx 帧在订阅建立后异步推到。
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  return renderer;
}

function getByLabel(container: TestInstance, label: string): TestInstance {
  const matches = container.queryAll((element) => element.props.accessibilityLabel === label);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing accessibilityLabel: ${label}`);
  return match;
}

describe("SpotMarketHeader", () => {
  it("统计行已按设计稿去掉，且不混入 perps-only 指标", async () => {
    const renderer = await renderHeader();

    const visibleText = textContent(renderer.container);
    // 市场类型 tabs 归 TradeScreen（屏级 chrome），头部自身不渲染。
    expect(
      renderer.container.queryAll((element) => element.props.testID === "trade-market-kind"),
    ).toHaveLength(0);
    expect(visibleText).not.toContain("24h volume");
    expect(visibleText).not.toContain("Market cap");
    expect(visibleText).not.toContain("Funding");
    expect(visibleText).not.toContain("Open interest");

    await act(async () => renderer.unmount());
  });

  it("按设计稿：类型 Tag + `abs / pct` 双值涨跌，且价格不在头部", async () => {
    const renderer = await renderHeader();

    const findByTestId = (testID: string): TestInstance | undefined =>
      renderer.container.queryAll((element) => element.props.testID === testID)[0];

    const tag = findByTestId("market-type-tag") as TestInstance;
    expect(textContent(tag)).toBe("Spot");
    // 三档里只有 HIP-3 走 accent，spot 恒中性（稿 screen-trade.jsx:586-588）。
    expect(tag.props.tone).toBe("neutral");
    // ctx 帧异步推到，等它落到头部。
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(textContent(findByTestId("market-24h-change") as TestInstance)).toBe(
        "+0.0900 / +2.00%",
      );
    });
    expect(textContent(findByTestId("trade-active-market") as TestInstance)).toBe("HYPE/USDC");
    expect(findByTestId("market-last-price")).toBeUndefined();

    await act(async () => renderer.unmount());
  });

  // 稿不分市场类型，看图键两面都有（差异表「现货 header 的 K 线键」，SIGLA-585）。
  // 点下去看到什么归 SIGLA-597——那票已落，现货 chart 屏自渲染，故这里放得出键。
  it("现货头部同样渲染看图键，按下走 onChart", async () => {
    const onChart = vi.fn();
    const renderer = await renderHeader({ onChart });

    await act(async () => getByLabel(renderer.container, "Chart").props.onPress());
    expect(onChart).toHaveBeenCalledOnce();

    await act(async () => renderer.unmount());
  });
});

// 新鲜度三态（ADR-0324，SIG-182）：真 transport + 真 feed，stale 靠假时钟走过 `activeSpotAssetCtx`
// 的 4.8s 阈值、lost 靠 SDK 非瞬时丢订阅；渲染原语与 perps 头部同一个 `FreshnessMark`。
describe("SpotMarketHeader 新鲜度", () => {
  afterEach(() => vi.useRealTimers());

  async function renderWithFakeClock() {
    vi.useFakeTimers();
    const runtime = createTestSpotRuntime({ assetCtxs: [ASSET_CTX] });
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <QueryClientProvider client={new QueryClient()}>
          <RuntimeRegistryProvider
            create={() => [
              bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
              bindRuntime(spotRuntimeSlot, runtime),
            ]}
          >
            <SpotMarketHeader
              market={market}
              onPicker={vi.fn()}
              onChart={vi.fn()}
              onSettings={vi.fn()}
            />
          </RuntimeRegistryProvider>
        </QueryClientProvider>,
      ),
    );
    for (let tick = 0; tick < 3; tick += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
    }
    return { renderer, runtime };
  }

  const markCount = (renderer: ReturnType<typeof createRoot>, testID: string): number =>
    renderer.container.queryAll((element) => element.props.testID === testID).length;

  it("fresh：不出任何标记", async () => {
    const { renderer } = await renderWithFakeClock();
    expect(markCount(renderer, "freshness-icon-stale")).toBe(0);
    expect(markCount(renderer, "freshness-icon-lost")).toBe(0);
    await act(async () => renderer.unmount());
  });

  it("🔴 activeSpotAssetCtx 超时无帧 ⇒ stale 标记；帧恢复即消失", async () => {
    const { renderer, runtime } = await renderWithFakeClock();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(markCount(renderer, "freshness-icon-stale")).toBe(1);
    expect(markCount(renderer, "freshness-icon-lost")).toBe(0);

    await act(async () => {
      runtime.sdk.push("activeSpotAssetCtx", { coin: "@107" }, { coin: "@107", ctx: ASSET_CTX });
    });
    expect(markCount(renderer, "freshness-icon-stale")).toBe(0);
    await act(async () => renderer.unmount());
  });

  it("🔴 订阅被非瞬时丢弃 ⇒ lost 标记", async () => {
    const { renderer, runtime } = await renderWithFakeClock();
    await act(async () => {
      runtime.sdk.failConfirmed(
        "activeSpotAssetCtx",
        { coin: "@107" },
        connectionTerminatedError(),
      );
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(markCount(renderer, "freshness-icon-lost")).toBe(1);
    expect(markCount(renderer, "freshness-icon-stale")).toBe(0);
    await act(async () => renderer.unmount());
  });
});
