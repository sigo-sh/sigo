// 盘口未就绪态骨架（SIGLA-643）——钉的是「骨架高度跟着面板算出来的档数 / 行距走」。
// 切 grouping 时这块面高频出现，档数对不上就是整个交易页上区跟着跳。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { HlOrderBookStatusView } from "@sigla/shared-kernel";

import { OrderBookStatePlaceholder } from "../../OrderBookGroupingSelector";
import { BOOK_RATIO_ROW_HEIGHT, BOOK_SEAM_BOX_HEIGHT } from "./orderBookDepth";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
// 盘口面板消费 Skeleton 读系统减弱动效（SIGLA-695），真 reanimated 在 jsdom 下 import 即炸 → 走替身 kit。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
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
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual("../../../../ui/patterns/state-panel/StatePanel")),
  ...(await vi.importActual("../../../../ui/primitives/skeleton/Skeleton")),
  ...(await vi.importActual("../../../../ui/primitives/skeleton/skeletonSlotKeys")),
  SheetHeader: "SheetHeader",
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "cyan", text3: "grey" }),
}));

function baseState(overrides: Partial<HlOrderBookStatusView> = {}): HlOrderBookStatusView {
  return {
    status: "empty",
    options: [],
    selectedOptionId: undefined,
    feed: "connecting",
    stale: false,
    freshness: "fresh",
    pendingOptionId: undefined,
    error: undefined,
    select: vi.fn(),
    retry: vi.fn(),
    ...overrides,
  } as HlOrderBookStatusView;
}

function render(node: React.ReactElement): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer.container;
}

/** 面板喂回来的排版量；槽测量回调在这里只是占位（布局由 `OrderBookPanel` 测）。 */
function metrics(sideDepth: number | undefined, rowHeight: number) {
  return { sideDepth, rowHeight, onSlotLayout: vi.fn() };
}

/** 骨架的档位行 = 显式钉了 height 的行盒。 */
function skeletonRows(container: TestInstance): TestInstance[] {
  return container.queryAll(
    (element) =>
      element.type === "View" &&
      String(element.props.className ?? "").startsWith("flex-row items-center justify-between") &&
      typeof element.props.style?.height === "number",
  );
}

describe("OrderBookStatePlaceholder 骨架", () => {
  it("档位行数 = 面板推导的档数，行高逐行取自面板算出的行距", () => {
    const container = render(
      <OrderBookStatePlaceholder state={baseState()} metrics={metrics(8, 27)} />,
    );

    const rows = skeletonRows(container);
    expect(rows).toHaveLength(16);
    for (const row of rows) expect(row.props.style.height).toBe(27);
  });

  it("骨架档位行排在与就绪态同一对槽里，ask 槽挂面板的测量回调", () => {
    const slotMetrics = metrics(4, 24);
    const container = render(
      <OrderBookStatePlaceholder state={baseState()} metrics={slotMetrics} />,
    );

    const askSlot = container.queryAll(
      (element) => element.props.testID === "trade-order-book-slot-ask",
    );
    expect(askSlot).toHaveLength(1);
    expect(askSlot[0]?.props.onLayout).toBe(slotMetrics.onSlotLayout);
    expect(
      container.queryAll((element) => element.props.testID === "trade-order-book-slot-bid"),
    ).toHaveLength(1);
  });

  it("中缝盒与比条行钉成与就绪态同一个高（两态共用槽高，差 1pt 就会跳档）", () => {
    const container = render(
      <OrderBookStatePlaceholder state={baseState()} metrics={metrics(4, 21)} />,
    );
    const heightOf = (testID: string) =>
      container.queryAll((element) => element.props.testID === testID)[0]?.props.style;

    expect(heightOf("order-book-skeleton-seam")).toEqual({ height: BOOK_SEAM_BOX_HEIGHT });
    expect(heightOf("order-book-skeleton-ratio")).toEqual({ height: BOOK_RATIO_ROW_HEIGHT });
  });

  it("槽高还没测出来时槽照样排出来（空着等测量），不退回固定高", () => {
    const container = render(
      <OrderBookStatePlaceholder state={baseState()} metrics={metrics(undefined, 21)} />,
    );

    expect(skeletonRows(container)).toHaveLength(0);
    expect(
      container.queryAll((element) => element.props.testID === "trade-order-book-slot-ask"),
    ).toHaveLength(1);
  });

  it("盘口列还没定高（无排版量）时不猜档数，退回与旧 spinner 同高的一块", () => {
    const container = render(<OrderBookStatePlaceholder state={baseState()} />);

    expect(skeletonRows(container)).toHaveLength(0);
    expect(
      container.queryAll((element) => String(element.props.className ?? "").includes("min-h-40")),
    ).toHaveLength(1);
  });

  it("整块失败态照旧给文案 + Retry，不渲骨架", () => {
    const container = render(
      <OrderBookStatePlaceholder state={baseState({ feed: "failed" })} metrics={metrics(8, 27)} />,
    );

    expect(
      container.queryAll((element) => element.props.testID === "order-book-failed"),
    ).toHaveLength(1);
    expect(skeletonRows(container)).toHaveLength(0);
  });

  it("切 grouping 的 pending 态换 testID，但骨架版式不变", () => {
    const container = render(
      <OrderBookStatePlaceholder
        state={baseState({ pendingOptionId: "px:1" })}
        metrics={metrics(8, 27)}
      />,
    );

    expect(
      container.queryAll((element) => element.props.testID === "order-book-switching-grouping"),
    ).toHaveLength(1);
    expect(skeletonRows(container)).toHaveLength(16);
  });
});
