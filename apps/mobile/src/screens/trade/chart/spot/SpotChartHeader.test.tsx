import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import {
  connectionTerminatedError,
  createTestPlatformRuntime,
  resubscribeTimeoutError,
} from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime, SpotMarket } from "@sigla/spot/testing";

import { SpotChartHeader } from "./SpotChartHeader";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const PUSH: { readonly kind: "push" } = { kind: "push" };

vi.mock("react-native", () => ({
  Platform: { OS: "ios", Version: "26" },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray | { message: string }, ...values: unknown[]) =>
      "message" in strings
        ? strings.message
        : strings.reduce((text, part, index) => text + part + String(values[index] ?? ""), ""),
  }),
}));
vi.mock("@lingui/react", () => ({
  // 宏把 <Trans> 编译成 @lingui/react 的 Trans，入参是 { id, message, values }。
  Trans: ({
    id,
    message,
    values,
  }: {
    id: string;
    message?: string;
    values?: Record<string, unknown>;
  }) =>
    (message ?? id).replace(/\{(\w+)\}/g, (match, key: string) =>
      values !== undefined && key in values ? String(values[key]) : match,
    ),
  useLingui: () => ({
    _: (
      descriptor: string | { id: string; message?: string; values?: Record<string, unknown> },
      values?: Record<string, unknown>,
    ) => {
      if (typeof descriptor === "string") return descriptor;
      const template = descriptor.message ?? descriptor.id;
      const bag = values ?? descriptor.values ?? {};
      return template.replace(/\{(\w+)\}/g, (match, key: string) =>
        key in bag ? String(bag[key]) : match,
      );
    },
  }),
}));
// 呈现外壳模块带 expo-router：只取 ✕ 动作的形状
vi.mock("../ChartPresentation", () => ({
  useChartSheetCloseAction: (onClose: () => void) => ({
    label: "Close",
    onPress: onClose,
    testID: "chart-sheet-close",
  }),
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#ACCENT", foreground: "#TEXT", mutedForeground: "#TEXT2" }),
}));
vi.mock("../../../../ui", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    Icon: "Ionicons",
    // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
    ...(await vi.importActual<typeof import("../../../../ui/foundation/toneClass")>(
      "../../../../ui/foundation/toneClass",
    )),
    ...(await vi.importActual<typeof import("../../../../ui/trading/signed-text/SignedText")>(
      "../../../../ui/trading/signed-text/SignedText",
    )),
    ...(await vi.importActual("../../../../ui/primitives/row/Row")),
    Coin: () => null,
    Tag: () => null,
    HeaderCapsuleButton: (props: { children?: ReactNode }) =>
      React.createElement("HeaderCapsuleButton", props, props.children),
    IconButton: (props: { name: string; tone?: string }) =>
      React.createElement("IconButton", props),
    // sheet 顶栏（sheet 呈现）：同样把标题视图原地画出来，props 留给断言。
    SheetHeader: (props: { titleView?: ReactNode }) =>
      React.createElement("SheetHeader", props, props.titleView),
    // 原生导航栏配置件：测试里把标题视图与右槽原地画出来。收藏星走 rightIcons，不再塞 right。
    Header: (props: {
      titleView?: ReactNode;
      right?: ReactNode;
      rightIcons?: ReadonlyArray<{ name: string; accessibilityLabel?: string }>;
    }) =>
      React.createElement(
        React.Fragment,
        null,
        props.titleView,
        props.right,
        ...(props.rightIcons ?? []).map((item) =>
          React.createElement("HeaderBarIcon", { key: item.accessibilityLabel, ...item }),
        ),
      ),
  };
});

vi.mock("../../../../platform/asset-branding/identity", () => ({
  currentSpotAssetLogoIdentity: () => undefined,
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
const ASSET_CTX = {
  coin: "@107",
  markPx: "4.59",
  prevDayPx: "4.5",
  dayNtlVlm: "123456",
  midPx: "4.59",
  circulatingSupply: "215000",
};

async function render() {
  vi.useFakeTimers();
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const runtime = createTestSpotRuntime({ assetCtxs: [ASSET_CTX] });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(spotRuntimeSlot, runtime),
          ]}
        >
          <SpotChartHeader market={market} presentation={PUSH} onPicker={vi.fn()} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(40);
    });
  }
  return { container: renderer.container, runtime };
}

const count = (container: TestInstance, testID: string) =>
  container.queryAll((element) => element.props.testID === testID).length;

// 新鲜度三态（ADR-0324，SIG-182）：涨跌幅与 Mark 同源 activeSpotAssetCtx，标记走共用 FreshnessMark。
describe("SpotChartHeader 新鲜度", () => {
  afterEach(() => vi.useRealTimers());

  it("fresh 无标记；瞬时失效 ⇒ stale（涨跌幅 + Mark 各一）；非瞬时丢弃 ⇒ lost", async () => {
    const fresh = await render();
    expect(count(fresh.container, "freshness-icon-stale")).toBe(0);
    expect(count(fresh.container, "freshness-icon-lost")).toBe(0);

    await act(async () => {
      fresh.runtime.sdk.failConfirmed(
        "activeSpotAssetCtx",
        { coin: "@107" },
        resubscribeTimeoutError(),
      );
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(count(fresh.container, "freshness-icon-stale")).toBe(2);
  });

  it("🔴 订阅被非瞬时丢弃 ⇒ lost", async () => {
    const { container, runtime } = await render();
    await act(async () => {
      runtime.sdk.failConfirmed(
        "activeSpotAssetCtx",
        { coin: "@107" },
        connectionTerminatedError(),
      );
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(count(container, "freshness-icon-lost")).toBe(2);
    expect(count(container, "freshness-icon-stale")).toBe(0);
  });
});
