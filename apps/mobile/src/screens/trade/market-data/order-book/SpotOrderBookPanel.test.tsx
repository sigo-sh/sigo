import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime, SpotMarket, type TestSpotRuntime } from "@sigla/spot/testing";

import { BOOK_ROW_HEIGHT } from "./orderBookDepth";
import { SpotOrderBookPanel } from "./SpotOrderBookPanel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** 下单卡基线高实测值（SIGLA-591）：盘口列高，档数由列内档位槽的实测高推导（见 layoutSlot）。 */
const COLUMN_BUDGET = 503.3;

/**
 * 模拟布局引擎：盘口列定高后 ask 档位槽上报实测高（test-renderer 不跑布局）。槽高
 * 8 行 + 5pt → 每侧 8 档。首帧槽高未知走占位，占位按契约挂着同一个测量回调。
 */
function layoutSlot(renderer: ReturnType<typeof createRoot>, height = BOOK_ROW_HEIGHT * 8 + 5) {
  const slot = renderer.container.queryAll(
    (element) =>
      element.props.testID === "trade-order-book-slot-ask" ||
      (typeof element.props.testID === "string" &&
        ["order-book-placeholder", "order-book-empty", "order-book-switching-grouping"].includes(
          element.props.testID,
        ) &&
        element.props.onLayout !== undefined),
  )[0];
  if (slot === undefined) throw new Error("Missing ask slot");
  act(() => slot.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 152, height } } }));
}

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  orderSizeUnit: "base" as "base" | "quote",
  mid: "38.125" as string | null,
  // 盘口预填闸只读同一份票据快照；引用须稳定（useSyncExternalStore）。
  ticketSnapshot: { fields: { bookPrefillDisabled: false } },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
// 盘口面板消费 Skeleton 读系统减弱动效（SIGLA-695），真 reanimated 在 jsdom 下 import 即炸 → 走替身 kit。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { readonly children: ReactNode }) => children,
  useLingui: () => ({
    t: (descriptor: string | { message: string }) =>
      typeof descriptor === "string" ? descriptor : descriptor.message,
  }),
}));
vi.mock("@lingui/react", () => ({
  Trans: ({ message }: { readonly message?: string }) => message ?? null,
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));
vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/trade-settings")>()),
  setOrderSizeUnit: vi.fn(),
  useOrderSizeUnit: () => mocks.orderSizeUnit,
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    primary: "blue",
    shortWash: "pink",
    long: "green",
    short: "red",
    foreground: "white",
    text3: "gray",
    longWash: "mint",
  }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("../../../../ui", async () => ({
  Icon: "Ionicons",
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../../../ui/foundation/toneClass")>(
    "../../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../../ui/trading/signed-text/SignedText")>(
    "../../../../ui/trading/signed-text/SignedText",
  )),
  ...(await vi.importActual("../../../../ui/primitives/skeleton/Skeleton")),
  ...(await vi.importActual("../../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../../ui/infra/sheet/useSheet")),
  ...(await vi.importActual("../../../../ui/primitives/skeleton/skeletonSlotKeys")),
  Button: "Button",
  SheetHeader: "SheetHeader",
  ...(await vi.importActual("../../../../ui/primitives/chip/Chip")),
}));
vi.mock("./OrderBookLevelDetailSheet", () => ({
  OrderBookLevelDetailSheet: () => null,
}));
vi.mock("../../spotOrderTicketContext", () => ({
  useSpotOrderTicketContext: () => ({
    dispatch: mocks.dispatch,
    display: {
      getSnapshot: () => mocks.ticketSnapshot,
      subscribe: () => () => undefined,
    },
  }),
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

/** 盘口 / 价差 / 最新价 / 参照 mid 全走真 spot hook：fake runtime 上按 HL wire 推帧。 */
function assetCtxFrame(midPx: string) {
  return {
    coin: "@107",
    ctx: {
      coin: "@107",
      midPx,
      markPx: "4.75",
      prevDayPx: "4.5",
      dayNtlVlm: "0",
      circulatingSupply: "0",
    },
  };
}

const BOOK_FRAME = {
  coin: "@107",
  time: 1,
  levels: [
    [
      { px: "4.5", sz: "2", n: 1 },
      { px: "4", sz: "1", n: 1 },
    ],
    [
      { px: "5", sz: "79783.71", n: 1 },
      { px: "6", sz: "1500.02", n: 1 },
    ],
  ],
};

function trade(px: string, time: number, tid: number) {
  return { coin: "@107", side: "B", px, sz: "1", time, hash: `0x${tid}`, tid };
}

async function flush(): Promise<void> {
  for (let tick = 0; tick < 3; tick += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function renderPanel(): Promise<{
  readonly renderer: ReturnType<typeof createRoot>;
  readonly runtime: TestSpotRuntime;
}> {
  const runtime = createTestSpotRuntime({
    frames: [
      // 真实 BBO（独立 bbo channel）：4.5 / 5 ⇒ 基点价差 1,052.6。
      {
        method: "bbo",
        params: { coin: "@107" },
        data: {
          coin: "@107",
          time: 1,
          bbo: [
            { px: "4.5", sz: "2", n: 1 },
            { px: "5", sz: "1", n: 1 },
          ],
        },
      },
      // 最新成交 4.75，上一笔 4.5 ⇒ tick 向上。
      {
        method: "trades",
        params: { coin: "@107" },
        data: [trade("4.5", 1, 1), trade("4.75", 2, 2)],
      },
      ...(mocks.mid === null
        ? []
        : [
            {
              method: "activeSpotAssetCtx",
              params: { coin: "@107" },
              data: assetCtxFrame(mocks.mid),
            },
          ]),
    ],
  });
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
          <SpotOrderBookPanel market={market} availableHeight={COLUMN_BUDGET} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 盘口走 HL 原生分组源：新 l2 channel 不受理时回落 l2Book（同 integration 测试的推帧顺序）。
  await act(async () =>
    runtime.sdk.failConfirmed("l2", { c: "@107" }, new Error("Unsupported l2")),
  );
  await act(async () => runtime.sdk.push("l2Book", { coin: "@107" }, BOOK_FRAME));
  await flush();
  return { renderer, runtime };
}

/** 参照 mid / BBO / 成交帧都是异步推到：等真实价格行上屏再断言。 */
async function untilBookRows(renderer: ReturnType<typeof createRoot>): Promise<void> {
  await vi.waitFor(async () => {
    await act(async () => undefined);
    expect(
      renderer.container.queryAll((node) => node.props.testID === "trade-order-book-price-ask-5"),
    ).toHaveLength(1);
  });
}

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function textContent(node: TestInstance): string {
  return node.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}

describe("SpotOrderBookPanel", () => {
  beforeEach(() => {
    mocks.dispatch.mockReset();
    mocks.mid = "38.125";
    mocks.orderSizeUnit = "base";
  });

  it("展示两列、深度、真实 BBO 指标与 grouping，且不显示 own-order marker", async () => {
    const { renderer } = await renderPanel();
    layoutSlot(renderer);
    await untilBookRows(renderer);

    expect(textContent(getByTestId(renderer.container, "trade-order-book-price-ask-5"))).toBe(
      "5.000",
    );
    expect(textContent(getByTestId(renderer.container, "trade-order-book-price-bid-4.5"))).toBe(
      "4.500",
    );
    expect(getByTestId(renderer.container, "spot-order-book")).toBeDefined();
    expect(textContent(getByTestId(renderer.container, "trade-order-book-header"))).toBe("Price");
    // 单位入列头（SIGLA-593，头部单行改版）：右格是当前数量单位，可点切 base ↔ quote。
    expect(textContent(getByTestId(renderer.container, "trade-order-book-unit-label"))).toBe(
      "HYPE",
    );
    expect(getByTestId(renderer.container, "trade-order-book-depth-bid-4.5")).toBeDefined();
    expect(getByTestId(renderer.container, "trade-order-book-depth-ask-5")).toBeDefined();
    expect(textContent(getByTestId(renderer.container, "trade-order-book-size-ask-5"))).toBe(
      "79.8K",
    );
    // Total 列已删：累计量只剩深度条与长按详情两个出口。
    expect(
      renderer.container.queryAll((element) =>
        String(element.props.testID ?? "").startsWith("trade-order-book-total-"),
      ),
    ).toHaveLength(0);
    // 中缝按设计稿改成「最新成交价（tick 着色）+ 基点价差」，BBO mid 不再上屏。
    const last = getByTestId(renderer.container, "trade-order-book-last");
    expect(textContent(last)).toBe("4.750");
    expect(String(last.props.className)).toContain("text-long");
    expect(textContent(getByTestId(renderer.container, "trade-order-book-spread-bps"))).toBe(
      "1,052.6 bps",
    );
    expect(getByTestId(renderer.container, "order-book-grouping-trigger")).toBeDefined();
    expect(
      renderer.container.queryAll((element) =>
        String(element.props.testID ?? "").startsWith("trade-order-book-own-order-"),
      ),
    ).toHaveLength(0);

    await act(async () =>
      getByTestId(renderer.container, "trade-order-book-price-bid-4").props.onPress(),
    );
    expect(mocks.dispatch).toHaveBeenCalledWith({
      type: "takeBookLevel",
      level: {
        level: { px: "4", total: "3", totalQuote: "13" },
        side: "bid",
        column: "price",
        unit: "base",
      },
    });

    await act(async () => renderer.unmount());
  });

  it("L2 先到 mid 后到，真实价格行等待同源显示精度", async () => {
    mocks.mid = null;
    const { renderer, runtime } = await renderPanel();
    layoutSlot(renderer);
    expect(
      renderer.container.queryAll((node) =>
        String(node.props.testID ?? "").startsWith("trade-order-book-price-"),
      ),
    ).toHaveLength(0);
    await act(async () =>
      runtime.sdk.push("activeSpotAssetCtx", { coin: "@107" }, assetCtxFrame("59.5")),
    );
    await untilBookRows(renderer);
    expect(textContent(getByTestId(renderer.container, "trade-order-book-price-ask-5"))).toBe(
      "5.000",
    );
    await act(async () => renderer.unmount());
  });

  it("quote 档展示逐档累计名义额，回填仍把投影的 base 累计交给内核", async () => {
    mocks.orderSizeUnit = "quote";
    const { renderer } = await renderPanel();
    layoutSlot(renderer);
    await untilBookRows(renderer);

    expect(textContent(getByTestId(renderer.container, "trade-order-book-unit-label"))).toBe(
      "USDC",
    );
    expect(textContent(getByTestId(renderer.container, "trade-order-book-size-ask-5"))).toBe(
      "398.9K",
    );

    await act(async () =>
      getByTestId(renderer.container, "trade-order-book-size-bid-4").props.onPress(),
    );
    expect(mocks.dispatch).toHaveBeenCalledWith({
      type: "takeBookLevel",
      level: {
        level: { px: "4", total: "3", totalQuote: "13" },
        side: "bid",
        column: "size",
        unit: "quote",
      },
    });

    await act(async () => renderer.unmount());
  });
});
