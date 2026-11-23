import { act, createElement } from "react";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { Numeric } from "@sigla/shared-kernel";

import { nativeSheetFake } from "../../../../ui/testing";
import { BOOK_RATIO_ROW_HEIGHT, BOOK_ROW_HEIGHT, BOOK_SEAM_BOX_HEIGHT } from "./orderBookDepth";
import {
  OrderBookPanel,
  type OrderBookLevelSelection,
  type OrderBookPlaceholderRender,
} from "./OrderBookPanel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** 盘口列高（= 下单卡实测高）。test-renderer 不跑布局，槽高由 `layoutSlot` 手动上报。 */
const COLUMN_HEIGHT = 503;
/** 档位槽实测高：放得下 8 行、差 5pt 满 9 行 → 每侧 8 档（SIGLA-591）。 */
const SLOT_HEIGHT = BOOK_ROW_HEIGHT * 8 + 5;

/** 占位桩：照真实骨架的契约把槽测量回调挂出去（未就绪期间槽由占位排）。 */
const injectedPlaceholder: OrderBookPlaceholderRender = (metrics) =>
  createElement("View", { testID: "injected-placeholder", onLayout: metrics?.onSlotLayout });

/**
 * 模拟布局引擎：列定高后 ask 槽上报实测高。首帧槽高未知走占位，故先找占位上挂的回调。
 */
function layoutSlot(renderer: ReturnType<typeof createRoot>, height = SLOT_HEIGHT): void {
  const slot = renderer.container.queryAll(
    (element) =>
      element.props.testID === "injected-placeholder" ||
      element.props.testID === "trade-order-book-slot-ask",
  )[0];
  if (slot === undefined) throw new Error("Missing ask slot");
  act(() => slot.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 152, height } } }));
}

vi.mock("../../../../ui", async () => ({
  Icon: "Ionicons",
  // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
  ...(await vi.importActual<typeof import("../../../../ui/foundation/toneClass")>(
    "../../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../../ui/trading/signed-text/SignedText")>(
    "../../../../ui/trading/signed-text/SignedText",
  )),
  ...(await vi.importActual("../../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../../ui/infra/sheet/useSheet")),
}));
vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("@expo/vector-icons", () => ({
  Ionicons: "Ionicons",
}));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: unknown }) => children,
  useLingui: () => ({ t: (descriptor: { message: string }) => descriptor.message }),
}));
vi.mock("@lingui/react", () => ({
  Trans: ({ message }: { message?: string }) => message ?? null,
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    long: "green",
    short: "red",
    foreground: "white",
    mutedForeground: "grey",
  }),
}));
vi.mock("./OrderBookLevelDetailSheet", () => ({
  OrderBookLevelDetailSheet: () => null,
}));

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

/**
 * 长价格（8 位小数）市场的最小可渲染输入：SIGLA-592 的折行现场。
 * `formatOfficialPrice` 可覆盖，用来构造「显示值 ≠ px 原值」的极端形态。
 */
function renderLongPricePanel({
  formatOfficialPrice = (value: Numeric) => String(value),
  onPickLevel = vi.fn<(selection: OrderBookLevelSelection) => void>(),
  unmeasured = false,
}: {
  formatOfficialPrice?: (value: Numeric) => string;
  onPickLevel?: (selection: OrderBookLevelSelection) => void;
  /** true 时模拟高度尚未测出（首帧）：面板应只渲染骨架。 */
  unmeasured?: boolean;
} = {}): ReturnType<typeof createRoot> {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      <OrderBookPanel
        market={{
          baseCoin: "PEPE",
          quoteCoin: "USDC",
          formatOfficialPrice,
          formatOfficialPriceFormatted: (value) => String(value),
          formatSizeForDisplay: (value) => String(value),
          formatOrderBookQuoteValue: (value) => String(value),
          supportsQuoteUnit: true,
        }}
        book={{
          grouping: createElement("View", { testID: "injected-grouping" }),
          placeholder: injectedPlaceholder,
          status: "ready",
          snapshot: {
            bids: [{ px: "0.00014843", sz: "12345678" }],
            asks: [{ px: "0.00014851", sz: "23456789" }],
          },
          stale: false,
        }}
        height={unmeasured ? undefined : COLUMN_HEIGHT}
        metrics={{
          midPx: "0.00014847",
          mid: new BigNumber("0.00014847"),
          spread: new BigNumber("0.00000008"),
          spreadPct: new BigNumber("0.0539"),
          spreadBps: new BigNumber("5.39"),
        }}
        lastTrade={{ lastPx: "0.00014843", direction: "up" }}
        onPickLevel={onPickLevel}
      />,
    ),
  );
  if (!unmeasured) layoutSlot(renderer);
  return renderer;
}

function allTextNodes(container: TestInstance): TestInstance[] {
  return container.queryAll((element) => element.type === "Text");
}

describe("OrderBookPanel 文字排版护栏（SIGLA-592）", () => {
  // 注：本 describe 只覆盖面板自身渲染的文字；grouping 触发器由父组件注入，
  // 它的同一份保证靠共享的 BookText 结构性给出，不在这里断言。
  it("面板渲染的所有文字单行不折行，且不吃系统字体缩放", async () => {
    const renderer = renderLongPricePanel();

    const texts = allTextNodes(renderer.container);
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) {
      expect(text.props.numberOfLines).toBe(1);
      expect(text.props.allowFontScaling).toBe(false);
    }

    await act(async () => renderer.unmount());
  });

  it("档位与中缝的行高显式钉死，长价格只降字号不降行高", async () => {
    const renderer = renderLongPricePanel();

    // 行高是 SIGLA-591 推导档数的输入量：降字号后必须仍由显式 lineHeight 决定。
    for (const testID of [
      "trade-order-book-price-bid-0.00014843",
      "trade-order-book-size-bid-0.00014843",
      "trade-order-book-last",
    ]) {
      const cell = getByTestId(renderer.container, testID);
      const text = cell.type === "Text" ? cell : allTextNodes(cell)[0];
      if (text === undefined) throw new Error(`Missing text under: ${testID}`);
      expect(typeof text.props.style?.lineHeight).toBe("number");
      // RN 的 adjustsFontSizeToFit 在系统大字体档位会把字形压塌（实测），这里不能用它。
      expect(text.props.adjustsFontSizeToFit).toBeUndefined();
    }

    await act(async () => renderer.unmount());
  });

  it("超长价格在 76pt 价格列里降字号（两列改版后 10 字符已放得下，14 字符仍要降）", async () => {
    const renderer = renderLongPricePanel({ formatOfficialPrice: () => "0.000000014843" });

    const priceCell = getByTestId(renderer.container, "trade-order-book-price-bid-0.00014843");
    const priceText = allTextNodes(priceCell)[0];
    if (priceText === undefined) throw new Error("Missing price text");
    expect(priceText.props.style.fontSize).toBeLessThan(12);
    expect(priceText.props.style.fontSize).toBeGreaterThanOrEqual(6);
    // 降的只是字号，行高仍由显式 lineHeight 钉死（SIGLA-591 推导档数的输入量）。
    expect(typeof priceText.props.style.lineHeight).toBe("number");

    await act(async () => renderer.unmount());
  });

  it("点击缩字号后的长价格档位，回填的仍是 px 原值而非显示值", async () => {
    const onPickLevel = vi.fn<(selection: OrderBookLevelSelection) => void>();
    // 显示层截断/缩放的极端形态：格式化结果与 px 原值完全不同。
    const renderer = renderLongPricePanel({ formatOfficialPrice: () => "0.00…", onPickLevel });

    act(() =>
      getByTestId(renderer.container, "trade-order-book-price-bid-0.00014843").props.onPress(),
    );
    expect(onPickLevel).toHaveBeenCalledWith(
      expect.objectContaining({ level: expect.objectContaining({ px: "0.00014843" }) }),
    );

    await act(async () => renderer.unmount());
  });
});

describe("OrderBookPanel 档数按可用高度推导（SIGLA-591）", () => {
  function rowCount(container: TestInstance, prefix: string): number {
    return container.queryAll((element) => String(element.props.testID ?? "").startsWith(prefix))
      .length;
  }

  it("高度未测出时只渲染骨架，不渲染档位行", async () => {
    const renderer = renderLongPricePanel({ unmeasured: true });

    expect(getByTestId(renderer.container, "injected-placeholder")).toBeDefined();
    expect(rowCount(renderer.container, "trade-order-book-price-")).toBe(0);
    expect(
      renderer.container.queryAll((element) => element.props.testID === "trade-order-book-last"),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("盘口列高钉成下单卡实测高，两侧档位进各自的 flex-1 槽（齐平由布局保证）", async () => {
    const renderer = renderLongPricePanel();

    const root = renderer.container.children[0];
    if (root === undefined || typeof root === "string") throw new Error("Missing root");
    expect(root.props.style).toEqual({ height: COLUMN_HEIGHT });
    for (const side of ["ask", "bid"]) {
      const slot = getByTestId(renderer.container, `trade-order-book-slot-${side}`);
      expect(String(slot.props.className)).toContain("flex-1");
      // 槽高变矮到下一次测量纠正前，多出的行被裁掉，不把盘口列撑得比下单卡长。
      expect(String(slot.props.className)).toContain("overflow-hidden");
    }

    await act(async () => renderer.unmount());
  });

  it("中缝盒与比条行钉成与骨架同一个高（两态共用槽高，差 1pt 就会跳档）", async () => {
    const renderer = renderLongPricePanel();

    expect(getByTestId(renderer.container, "trade-order-book-seam").props.style).toEqual({
      height: BOOK_SEAM_BOX_HEIGHT,
    });
    expect(getByTestId(renderer.container, "trade-order-book-ratio").props.style).toEqual({
      height: BOOK_RATIO_ROW_HEIGHT,
    });

    await act(async () => renderer.unmount());
  });

  it("槽高每次上报都重算档数：下单卡变高变矮，档数实时跟随", async () => {
    const renderer = renderLongPricePanel();
    expect(rowCount(renderer.container, "trade-order-book-placeholder-ask-")).toBe(7);

    layoutSlot(renderer, BOOK_ROW_HEIGHT * 5);
    expect(rowCount(renderer.container, "trade-order-book-placeholder-ask-")).toBe(4);
    expect(rowCount(renderer.container, "trade-order-book-placeholder-bid-")).toBe(4);

    layoutSlot(renderer, BOOK_ROW_HEIGHT * 10);
    expect(rowCount(renderer.container, "trade-order-book-placeholder-ask-")).toBe(9);

    await act(async () => renderer.unmount());
  });

  it("列高未定时不给占位排版量（槽撑不开，占位退回固定高一块）", async () => {
    const placeholder = vi.fn<OrderBookPlaceholderRender>(injectedPlaceholder);
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      renderer.render(
        <OrderBookPanel
          market={{
            baseCoin: "TEST",
            quoteCoin: "USDC",
            formatOfficialPrice: String,
            formatOfficialPriceFormatted: String,
            formatSizeForDisplay: String,
            formatOrderBookQuoteValue: String,
            supportsQuoteUnit: true,
          }}
          book={{ status: "unready", grouping: null, placeholder }}
          metrics={{ midPx: undefined, mid: null, spread: null, spreadPct: null, spreadBps: null }}
          lastTrade={{ lastPx: undefined, direction: "flat" }}
          onPickLevel={vi.fn()}
        />,
      ),
    );

    expect(placeholder).toHaveBeenLastCalledWith(undefined);

    await act(async () => renderer.unmount());
  });

  it("深度不足时用占位行补满，两侧行数等于推导档数的一半", async () => {
    // 槽高推出每侧 8 档，快照只有 1 档 → 每侧补 7 行占位。
    const renderer = renderLongPricePanel();

    expect(rowCount(renderer.container, "trade-order-book-price-ask-")).toBe(1);
    expect(rowCount(renderer.container, "trade-order-book-placeholder-ask-")).toBe(7);
    expect(rowCount(renderer.container, "trade-order-book-price-bid-")).toBe(1);
    expect(rowCount(renderer.container, "trade-order-book-placeholder-bid-")).toBe(7);

    // 占位行没有真实档位，不能可点——回填无从谈起。
    for (const placeholder of renderer.container.queryAll((element) =>
      String(element.props.testID ?? "").startsWith("trade-order-book-placeholder-"),
    )) {
      expect(placeholder.props.onPress).toBeUndefined();
      expect(placeholder.props.accessible).toBe(false);
    }

    await act(async () => renderer.unmount());
  });
});

describe("OrderBookPanel entity-agnostic seam", () => {
  it("只靠结构化市场与盘口输入渲染，未注入 own-order 能力时不显示 marker", async () => {
    const onPickLevel = vi.fn<(selection: OrderBookLevelSelection) => void>();
    const renderer = createRoot({ textComponentTypes: ["Text"] });

    act(() =>
      renderer.render(
        <OrderBookPanel
          market={{
            baseCoin: "TEST",
            quoteCoin: "USDC",
            formatOfficialPrice: (value) => `price:${value}`,
            formatOfficialPriceFormatted: (value) => `formatted:${value}`,
            formatSizeForDisplay: (value) => `size:${value}`,
            formatOrderBookQuoteValue: (value) => `quote:${value}`,
            supportsQuoteUnit: true,
          }}
          book={{
            grouping: createElement("View", { testID: "injected-grouping" }),
            placeholder: injectedPlaceholder,
            status: "ready",
            snapshot: {
              bids: [{ px: "99", sz: "2" }],
              asks: [{ px: "101", sz: "3" }],
            },
            stale: false,
          }}
          height={COLUMN_HEIGHT}
          metrics={{
            midPx: "100",
            mid: new BigNumber("100"),
            spread: new BigNumber("2"),
            spreadPct: new BigNumber("2"),
            spreadBps: new BigNumber("200"),
          }}
          lastTrade={{ lastPx: "100.5", direction: "up" }}
          onPickLevel={onPickLevel}
        />,
      ),
    );
    layoutSlot(renderer);

    expect(getByTestId(renderer.container, "injected-grouping")).toBeDefined();
    // 中缝渲染注入的最新成交价（按 tick 方向着色）与基点价差，不再渲染 BBO mid。
    const lastCell = getByTestId(renderer.container, "trade-order-book-last");
    expect(lastCell.props.children).toBe("price:100.5");
    expect(String(lastCell.props.className)).toContain("text-long");
    expect(getByTestId(renderer.container, "trade-order-book-spread-bps").props.children).toBe(
      "200.0 bps",
    );
    expect(
      renderer.container.queryAll((element) =>
        String(element.props.testID ?? "").startsWith("trade-order-book-own-order-"),
      ),
    ).toHaveLength(0);

    act(() => getByTestId(renderer.container, "trade-order-book-price-bid-99").props.onPress());
    expect(onPickLevel).toHaveBeenCalledWith({
      level: { px: "99", total: "2", totalQuote: "198" },
      side: "bid",
      column: "price",
      unit: "base",
    });

    await act(async () => renderer.unmount());
  });
});

describe("OrderBookPanel 两列口径（SIGLA-593）", () => {
  /** 两档快照：第二档的「该档量」与「累计量」不同，才能区分显示与回填两个口径。 */
  function renderTwoLevelPanel(
    supportsQuoteUnit: boolean,
    spreadBps: BigNumber = new BigNumber("200"),
  ): {
    renderer: ReturnType<typeof createRoot>;
    onPickLevel: ReturnType<typeof vi.fn<(selection: OrderBookLevelSelection) => void>>;
  } {
    const onPickLevel = vi.fn<(selection: OrderBookLevelSelection) => void>();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      renderer.render(
        <OrderBookPanel
          market={{
            baseCoin: "TEST",
            quoteCoin: "USDC",
            formatOfficialPrice: (value) => `price:${value}`,
            formatOfficialPriceFormatted: (value) => `formatted:${value}`,
            formatSizeForDisplay: (value) => `size:${value}`,
            formatOrderBookQuoteValue: (value) => `quote:${value}`,
            supportsQuoteUnit,
          }}
          book={{
            grouping: createElement("View", { testID: "injected-grouping" }),
            placeholder: injectedPlaceholder,
            status: "ready",
            snapshot: {
              bids: [
                { px: "99", sz: "2" },
                { px: "98", sz: "3" },
              ],
              asks: [{ px: "101", sz: "1" }],
            },
            stale: false,
          }}
          height={COLUMN_HEIGHT}
          metrics={{
            midPx: "100",
            mid: new BigNumber("100"),
            spread: new BigNumber("2"),
            spreadPct: new BigNumber("2"),
            spreadBps,
          }}
          lastTrade={{ lastPx: "100.5", direction: "up" }}
          onPickLevel={onPickLevel}
        />,
      ),
    );
    layoutSlot(renderer);
    return { renderer, onPickLevel };
  }

  it("只剩价格与数量两列，Total 列与列名行都不再渲染", async () => {
    const { renderer } = renderTwoLevelPanel(true);

    expect(
      renderer.container.queryAll((element) =>
        String(element.props.testID ?? "").startsWith("trade-order-book-total-"),
      ),
    ).toHaveLength(0);
    expect(
      renderer.container.queryAll(
        (element) => element.props.testID === "trade-order-book-header-total",
      ),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("数量列显示该档量，点它回填的仍是累计量（ADR-0103 镜像 HL 官方）", async () => {
    const { renderer, onPickLevel } = renderTwoLevelPanel(true);

    // 第二档：该档量 3，累计量 2 + 3 = 5。显示 3、回填 5，两个口径刻意不同。
    const sizeCell = getByTestId(renderer.container, "trade-order-book-size-bid-98");
    const sizeText = allTextNodes(sizeCell)[0];
    if (sizeText === undefined) throw new Error("Missing size text");
    expect(sizeText.props.children).toBe("size:3");

    act(() => sizeCell.props.onPress());
    expect(onPickLevel).toHaveBeenCalledWith({
      level: { px: "98", total: "5", totalQuote: "492" },
      side: "bid",
      column: "size",
      unit: "base",
    });

    await act(async () => renderer.unmount());
  });

  it("长按任意一格开档位详情（Total 列消失后的入口）", async () => {
    const { renderer } = renderTwoLevelPanel(true);
    const details = nativeSheetFake.sheet("order-book-level-details-sheet");

    for (const testID of ["trade-order-book-price-bid-98", "trade-order-book-size-bid-98"]) {
      await act(async () => getByTestId(renderer.container, testID).props.onLongPress());
      expect(details.mounted).toBe(true);
      await act(async () => details.userDismiss());
      expect(details.mounted).toBe(false);
    }

    await act(async () => renderer.unmount());
  });

  it("四位数 spread 的 bps 连单位一起放得下（宽度要扣掉 `pl-1`）", async () => {
    // 低流动性 spot 实测现场（HYPE/USDC `1428.4 bps`）：不扣 pl-1 会算出恰好铺满 58pt 的
    // 字号，而实际盒子只有 54pt，末尾被截成 `1428.4 b…`。
    const { renderer } = renderTwoLevelPanel(true, new BigNumber("1428.4"));

    const bps = getByTestId(renderer.container, "trade-order-book-spread-bps");
    // 千分位经数字门面（SIGLA-1084），字号按实际串长自适应，分组符同样计入宽度。
    expect(bps.props.children).toBe("1,428.4 bps");
    // 等宽字体：字符数 × 0.6 × 字号 必须落在 152 − 94 − 4 = 54pt 内。
    expect("1,428.4 bps".length * 0.6 * bps.props.style.fontSize).toBeLessThanOrEqual(54);

    await act(async () => renderer.unmount());
  });

  it("支持 quote 单位时头部右侧单位可点切换", async () => {
    const { renderer } = renderTwoLevelPanel(true);

    expect(
      renderer.container.queryAll((element) => element.props.testID === "trade-order-book-unit"),
    ).toHaveLength(1);

    await act(async () => renderer.unmount());
  });

  it("HIP-3（不支持 quote 单位）时单位不可点，锁 base 符号", async () => {
    const { renderer } = renderTwoLevelPanel(false);

    expect(
      renderer.container.queryAll((element) => element.props.testID === "trade-order-book-unit"),
    ).toHaveLength(0);
    expect(getByTestId(renderer.container, "trade-order-book-unit-label").props.children).toBe(
      "TEST",
    );

    await act(async () => renderer.unmount());
  });
});

describe("OrderBookPanel 档位行身份稳定（SIGLA-1217）", () => {
  function renderBook(renderer: ReturnType<typeof createRoot>, bidPx: string, askPx: string): void {
    act(() =>
      renderer.render(
        <OrderBookPanel
          market={{
            baseCoin: "BTC",
            quoteCoin: "USDC",
            formatOfficialPrice: (value) => String(value),
            formatOfficialPriceFormatted: (value) => String(value),
            formatSizeForDisplay: (value) => String(value),
            formatOrderBookQuoteValue: (value) => String(value),
            supportsQuoteUnit: true,
          }}
          book={{
            grouping: createElement("View", { testID: "injected-grouping" }),
            placeholder: injectedPlaceholder,
            status: "ready",
            snapshot: {
              bids: [{ px: bidPx, sz: "1" }],
              asks: [{ px: askPx, sz: "1" }],
            },
            stale: false,
          }}
          height={COLUMN_HEIGHT}
          metrics={{
            midPx: "100",
            mid: new BigNumber("100"),
            spread: new BigNumber("1"),
            spreadPct: new BigNumber("1"),
            spreadBps: new BigNumber("100"),
          }}
          lastTrade={{ lastPx: "100", direction: "up" }}
          onPickLevel={vi.fn()}
        />,
      ),
    );
  }

  it("最优档价格变化时价格格是同一个原生节点：按压中途价格一跳，press 不会随旧节点丢失", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    renderBook(renderer, "99", "101");
    layoutSlot(renderer);
    const bidBefore = getByTestId(renderer.container, "trade-order-book-price-bid-99");
    const askBefore = getByTestId(renderer.container, "trade-order-book-price-ask-101");

    renderBook(renderer, "98", "102");

    expect(getByTestId(renderer.container, "trade-order-book-price-bid-98")).toBe(bidBefore);
    expect(getByTestId(renderer.container, "trade-order-book-price-ask-102")).toBe(askBefore);

    await act(async () => renderer.unmount());
  });
});
