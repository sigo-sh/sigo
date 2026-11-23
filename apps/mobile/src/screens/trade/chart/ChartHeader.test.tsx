import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { perpsRuntimeSlot, type AssetCtx } from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket, type TestPerpsFrame } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { ChartHeader } from "./ChartHeader";
import type { ChartPresentation } from "./ChartPresentation";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const PUSH: { readonly kind: "push" } = { kind: "push" };

vi.mock("react-native", () => ({
  Platform: { OS: "ios", Version: "26" },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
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
/** 行情摆设：ctx → `activeAssetCtx` 帧，lastPx → 一笔 `trades` 帧，highLow → 24h 1h candle 快照。 */
const marketData: {
  ctx: AssetCtx | undefined;
  lastPx: string | undefined;
  highLow: { high: string; low: string } | undefined;
} = { ctx: undefined, lastPx: undefined, highLow: undefined };
// 呈现外壳模块带 expo-router：只取 ✕ 动作的形状
vi.mock("./ChartPresentation", () => ({
  useChartSheetCloseAction: (onClose: () => void) => ({
    label: "Close",
    onPress: onClose,
    testID: "chart-sheet-close",
  }),
}));
vi.mock("../../../platform/asset-branding/identity", () => ({
  currentPerpAssetLogoIdentity: () => undefined,
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#ACCENT", foreground: "#TEXT", mutedForeground: "#TEXT2" }),
}));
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
    ...(await vi.importActual("../../../ui/primitives/row/Row")),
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

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

function createRuntime() {
  const frames: TestPerpsFrame[] =
    marketData.lastPx === undefined
      ? []
      : [
          {
            method: "trades",
            params: { coin: "ETH" },
            data: [
              {
                coin: "ETH",
                side: "B",
                px: marketData.lastPx,
                sz: "1",
                hash: "0x0",
                time: 1,
                tid: 1,
              },
            ],
          },
        ];
  const { highLow } = marketData;
  return createTestPerpsRuntime({
    ...(marketData.ctx === undefined ? {} : { assetCtxs: { ETH: marketData.ctx } }),
    frames,
    info: {
      candleSnapshot: () =>
        highLow === undefined
          ? []
          : [
              {
                t: 0,
                T: 0,
                s: "ETH",
                i: "1h",
                o: "1",
                c: "1",
                h: highLow.high,
                l: highLow.low,
                v: "1",
                n: 1,
              },
            ],
    },
  });
}

/** 真行情 hook 跑在 fake perps runtime 上；订阅在微任务里建立，ctx / trades feed 按 rAF 合帧，等过一帧再读。 */
async function render(presentation: ChartPresentation = PUSH): Promise<TestInstance> {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const runtime = createRuntime();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(perpsRuntimeSlot, runtime),
          ]}
        >
          <ChartHeader market={market} presentation={presentation} onPicker={vi.fn()} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 40)));
  return renderer.container;
}

function textAt(container: TestInstance, index: number): string {
  const nodes = container.queryAll((element) => element.type === "Text");
  return String(nodes[index]?.children?.join("") ?? "");
}

describe("ChartHeader", () => {
  beforeEach(() => {
    marketData.ctx = undefined;
    marketData.lastPx = undefined;
    marketData.highLow = undefined;
  });

  it("币对标题走导航栏胶囊 HeaderCapsuleButton，字号与对话头一致", async () => {
    const container = await render();
    const trigger = container.queryAll(
      (element) => element.props.testID === "market-picker-trigger",
    );
    expect(trigger).toHaveLength(1);
    expect(trigger[0]?.type).toBe("HeaderCapsuleButton");
    const name = container.queryAll((element) => element.props.testID === "chart-active-market");
    expect(name[0]?.props.className).toContain("text-title");
    expect(name[0]?.props.className).not.toContain("text-title-lg");
  });

  // 返回归系统返回键（SIGLA-1697）。收藏星交给 Header rightIcons（SIGLA-1742）：
  // iOS 26+ 是系统栏按钮，旧系统由 Header 自己画 IconButton。本屏不再自绘。
  it("头部不自绘返回键，收藏星交给 Header 的 rightIcons", async () => {
    const container = await render();
    expect(
      container.queryAll(
        (element) => element.type === "IconButton" && element.props.name === "arrow-back",
      ),
    ).toHaveLength(0);
    const stars = container.queryAll((element) => element.type === "HeaderBarIcon");
    expect(stars).toHaveLength(1);
    expect(stars[0]?.props.name).toBe("star-outline");
    expect(stars[0]?.props.accessibilityLabel).toBe("Add to favorites");
  });

  // 稿 screen-chart.jsx 的右栏是 High / Low / 币本位量 / USD 量四格；OI 不在稿的头部（它在
  // Funding tab）。币本位量走 HL 一等字段 `dayBaseVlm`，不是 `dayNtlVlm ÷ mark` 的近似派生。
  it("右栏四格照稿：High / Low / 24h 币本位量 / 24h USD 量，不含 Open interest", async () => {
    marketData.ctx = {
      markPx: "2500",
      prevDayPx: "2400",
      funding: "0.00001",
      openInterest: "700",
      dayNtlVlm: "2050000000",
      dayBaseVlm: "527800",
      oraclePx: "2500",
      midPx: "2500",
      premium: "0",
    };
    const container = await render();
    const labels = container
      .queryAll((element) => element.type === "Text")
      .map((element) => String(element.children?.join("") ?? ""));

    expect(labels).toContain("24h high");
    expect(labels).toContain("24h low");
    expect(labels).toContain("24h vol (ETH)");
    expect(labels).toContain("24h vol (USD)");
    expect(labels).not.toContain("Open interest");
    expect(labels).toContain("527.8K");
    expect(labels).toContain("$2.05B");
  });

  it("缺 dayBaseVlm 时币本位量显示 — 而不是假 0", async () => {
    marketData.ctx = {
      markPx: "2500",
      prevDayPx: "2400",
      funding: "0.00001",
      openInterest: "700",
      dayNtlVlm: "2050000000",
      oraclePx: "2500",
      midPx: "2500",
      premium: "0",
    };
    const container = await render();
    const rows = container
      .queryAll((element) => element.type === "Text")
      .map((element) => String(element.children?.join("") ?? ""));
    const labelIndex = rows.indexOf("24h vol (ETH)");

    expect(labelIndex).toBeGreaterThan(-1);
    expect(rows[labelIndex + 1]).toBe("—");
  });

  // 稿的价格块是四行：`Last price` 标签 / 大字最新价 / `$价 + 涨跌幅` / Mark。
  it("价格块照稿摆四行，标签在大字之上", async () => {
    marketData.ctx = {
      markPx: "2500",
      prevDayPx: "2400",
      funding: "0.00001",
      openInterest: "700",
      dayNtlVlm: "1",
      dayBaseVlm: "1",
      oraclePx: "2500",
      midPx: "2500",
      premium: "0",
    };
    marketData.lastPx = "2505.5";
    const container = await render();

    expect(textAt(container, 1)).toBe("Last price");
    expect(textAt(container, 2)).toBe("2,505.5");
    expect(textAt(container, 3)).toBe("$2,505.5");
    expect(textAt(container, 4)).toBe("+4.17%");
  });

  // 行情头全是只读镜像（SIGLA-746 / ADR-0134 决策 1）：与官方前端逐位一致 ⇒ ROUND_HALF_UP。
  // ETH szDecimals=4 ⇒ maxDp=2，`2505.55` / `2510.25` 都恰落在 5 sig figs 的半位上：
  // HALF_UP 出 `2,505.6` / `2,510.3`，旧的静默 FLOOR 出 `2,505.5` / `2,510.2`（与官方差一分）。
  it("半位价按镜像门向上取，不再静默 FLOOR", async () => {
    marketData.ctx = {
      markPx: "2510.25",
      prevDayPx: "2400",
      funding: "0.00001",
      openInterest: "700",
      dayNtlVlm: "1",
      dayBaseVlm: "1",
      oraclePx: "2500",
      midPx: "2500",
      premium: "0",
    };
    marketData.lastPx = "2505.55";
    marketData.highLow = { high: "2520.15", low: "2400.45" };
    const container = await render();

    expect(textAt(container, 2)).toBe("2,505.6");
    const rows = container
      .queryAll((element) => element.type === "Text")
      .map((element) => element.children.join(""));
    expect(rows).toContain("2,520.2");
    expect(rows).toContain("2,400.5");
    expect(rows.some((text) => text.includes("2,510.3"))).toBe(true);
  });

  // SIGLA-2082：从搜索打开的 sheet 呈现不碰原生导航栏（那是背后搜索页的栏），顶栏换 SheetHeader：
  // 左 ✕ 取消、币种块居中、收藏星在右。
  it("sheet 呈现走 SheetHeader：左 ✕ 关 sheet，不配置原生导航栏", async () => {
    const onClose = vi.fn();
    const container = await render({ kind: "sheet", onClose, onTrade: vi.fn() });

    const sheetHeaders = container.queryAll((element) => element.type === "SheetHeader");
    expect(sheetHeaders).toHaveLength(1);
    expect(container.queryAll((element) => element.type === "HeaderBarIcon")).toHaveLength(0);
    const props = sheetHeaders[0]?.props as {
      cancel: { onPress: () => void; testID: string };
      rightIcon: { icon: string; label: string };
    };
    expect(props.cancel.testID).toBe("chart-sheet-close");
    props.cancel.onPress();
    expect(onClose).toHaveBeenCalledOnce();
    expect(props.rightIcon).toMatchObject({ icon: "star-outline", label: "Add to favorites" });
    // 币种块（picker 入口）照旧在标题位
    expect(
      container.queryAll((element) => element.props.testID === "market-picker-trigger"),
    ).toHaveLength(1);
  });
});
