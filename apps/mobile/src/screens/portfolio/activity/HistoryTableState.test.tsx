// 历史表状态呈现（SIGLA-519）的证据。判据四层：
//   ① 五个 kind 的呈现互斥：loading / error / ready / degraded 各出各的，且
//      **`No … history` 只可能来自 ready + 零行**——这条正是本票要反证的旧行为；
//   ② 无缓存 error 出安全说明（不含底层 error message）+ 具名可访问 Retry；
//   ③ Retry 单飞：`isRetrying` 时按钮 disabled、重复点击不再触发契约的 retry；
//   ④ degraded 保留整批 stale rows + 明确的刷新失败提示，重试期间行不消失。
import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AccountHistoryRead, AccountHistoryTable } from "@sigla/portfolio";

import { HistoryTableState } from "./HistoryTableState";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
// Skeleton 读系统减弱动效（SIGLA-695），真 reanimated 在 jsdom 下 import 即炸 → 走替身 kit。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
// 带占位符的文案编译成 `{id, message, values}` 描述符，故替身要真做一次 ICU 代入——
// 否则截断提示里的数字断言等于没断言。
function interpolate(descriptor: { message?: string; values?: Record<string, unknown> }): string {
  const message = descriptor.message ?? "";
  const values = descriptor.values ?? {};
  return message.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match,
  );
}

const translate = (
  descriptor: { message?: string; values?: Record<string, unknown> } | string,
): string => (typeof descriptor === "string" ? descriptor : interpolate(descriptor));

vi.mock("@lingui/react", () => ({
  // `t` 宏取 `_`；`i18n._(msg(...))` 取 `i18n`——两个入口都要有，否则带占位符的那句直接崩。
  useLingui: () => ({ _: translate, i18n: { _: translate } }),
}));
// Button 用真件：testID / disabled / a11y label 都落在它内部的 Pressable 上，正是本测的判据。
// FlashList 用假件：本仓不用 flash-list 的官方 mock（它只给 jest 专用 jestSetup.js）。
// 假件全量挂载 data（不虚拟化）、渲染 ListHeader / ListEmpty，其余 props 原样透到元素上——
// testID / refreshControl / contentContainerClassName 这类容器 prop 只能在这里被断言到。
vi.mock("../../../ui", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  const { Button } = await vi.importActual<typeof import("../../../ui")>(
    "../../../ui/primitives/button/Button",
  );
  const { Skeleton, SkeletonBlocks } = await vi.importActual<typeof import("../../../ui")>(
    "../../../ui/primitives/skeleton/Skeleton",
  );
  const { skeletonSlotKeys } = await vi.importActual<typeof import("../../../ui")>(
    "../../../ui/primitives/skeleton/skeletonSlotKeys",
  );
  return {
    ...(await vi.importActual("../../../ui/patterns/callout/Callout")),
    ...(await vi.importActual("../../../ui/patterns/error-card/ErrorCard")),
    ...(await vi.importActual("../../../ui/patterns/degraded-notice/DegradedNotice")),
    SkeletonList: (await import("../../../ui/testing")).SkeletonListFake,
    ...(await vi.importActual("../../../ui/foundation/radius")),
    Button,
    Coin: "Coin",
    FlashList: ({
      data,
      renderItem,
      ListHeaderComponent,
      ListEmptyComponent,
      ...rest
    }: {
      data: readonly unknown[];
      renderItem: (input: { item: unknown; index: number }) => ReactNode;
      ListHeaderComponent?: ReactNode;
      ListEmptyComponent?: ReactNode;
    }) =>
      React.createElement(
        "FlashList",
        rest,
        ListHeaderComponent,
        data.length === 0
          ? ListEmptyComponent
          : data.map((item, index) =>
              React.createElement(React.Fragment, { key: index }, renderItem({ item, index })),
            ),
      ),
    Skeleton,
    SkeletonBlocks,
    skeletonSlotKeys,
  };
});

const retry = vi.fn();

function query(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

/** 状态块（ErrorCard / DegradedNotice）里按 alert 播报的那句：testID 挂块根，播报句是其中的 Text。 */
function alertIn(container: TestInstance, testID: string): TestInstance | undefined {
  return query(container, testID)?.queryAll(
    (element) => element.type === "Text" && element.props.accessibilityRole === "alert",
  )[0];
}

function texts(container: TestInstance): string[] {
  return container
    .queryAll((element) => element.type === "Text" && typeof element.props.children === "string")
    .map((element) => String(element.props.children));
}

type WindowModel = NonNullable<Parameters<typeof HistoryTableState<string>>[0]["window"]>;

async function render(
  read: AccountHistoryRead<string>,
  table: AccountHistoryTable = "orderHistory",
  windowModel?: WindowModel,
) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <HistoryTableState
        table={table}
        read={read}
        renderRow={(row) => <Row id={row} />}
        keyExtractor={(row) => row}
        {...(windowModel ? { window: windowModel } : {})}
      />,
    ),
  );
  return renderer;
}

const onClearFilters = vi.fn();

function windowModel(overrides: Partial<WindowModel> = {}): WindowModel {
  return {
    visibleCount: 0,
    matchingCount: 0,
    isTruncated: false,
    isFilteredEmpty: false,
    onClearFilters,
    ...overrides,
  };
}

// 行卡片的替身：真件各有各的单测，此处只判「有没有被渲染、渲染了哪几行」。
const RowCard = "row-card" as unknown as (props: { testID: string }) => null;

function Row({ id }: { id: string }) {
  return <RowCard testID={`row-${id}`} />;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("历史表按表状态呈现（SIGLA-519）", () => {
  it("loading 出加载中，且不出任何 `No … history` 空态", async () => {
    const renderer = await render({ kind: "loading" });

    expect(query(renderer.container, "history-orders-loading")).toBeDefined();
    expect(query(renderer.container, "history-orders-empty")).toBeUndefined();
    expect(texts(renderer.container)).not.toContain("No order history");
    await act(async () => renderer.unmount());
  });

  it("loading 的骨架按各表自己的卡形状排（SIGLA-643）——共用一种就会在切 tab 时跳版", async () => {
    // 字段格数逐表对着 renderCard 那张卡：订单 5 行 KV 列表（SIGLA-830 照稿改单列）/
    // 成交 4 行 KV 列表（SIGLA-831 照稿改单列，Role 去掉后 Price/Size/Trade Value/Fee 共 4 行）/
    // 资金费 2 行 KV 列表（SIGLA-832 照稿改单列：Size / Rate）。
    const fieldsPerCard = async (table: AccountHistoryTable, classNamePrefix: string) => {
      const renderer = await render({ kind: "loading" }, table);
      const count = renderer.container.queryAll((element) =>
        String(element.props.className ?? "").startsWith(classNamePrefix),
      ).length;
      await act(async () => renderer.unmount());
      return count;
    };

    // 每屏 4 张卡。
    expect(
      await fieldsPerCard("orderHistory", "flex-row items-baseline justify-between gap-3"),
    ).toBe(20);
    expect(
      await fieldsPerCard("tradeHistory", "flex-row items-baseline justify-between gap-3"),
    ).toBe(16);
    expect(
      await fieldsPerCard("fundingHistory", "flex-row items-baseline justify-between gap-3"),
    ).toBe(8);
  });

  it("骨架色块脉冲，且颜色只来自主题 token", async () => {
    const renderer = await render({ kind: "loading" });

    // 脉冲由外层 `SkeletonBlocks` 统一驱动；色块按 token 打头的 className 认。
    const pulsing = renderer.container.queryAll((element) =>
      Boolean((element.props.style as { animationName?: unknown } | undefined)?.animationName),
    );
    expect(pulsing.length).toBeGreaterThan(0);
    const blocks = renderer.container.queryAll((element) =>
      /^bg-(fill-2|fill-3) /.test(String(element.props.className ?? "")),
    );
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      expect(String(block.props.className)).toMatch(/bg-(fill-2|fill-3)/);
      expect(String(block.props.className)).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
    }
    await act(async () => renderer.unmount());
  });

  it("只有 ready + 零行才是真实空历史", async () => {
    const renderer = await render({ kind: "ready", rows: [] });

    expect(query(renderer.container, "history-orders-empty")?.props.children).toBe(
      "No order history",
    );
    expect(query(renderer.container, "history-orders-error")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("无缓存 error 出安全说明 + 具名可访问 Retry，且不冒充空态", async () => {
    const renderer = await render({ kind: "error", retry, isRetrying: false });

    const message = alertIn(renderer.container, "history-orders-error");
    expect(message?.props.children).toBe("We couldn’t load your order history.");
    expect(query(renderer.container, "history-orders-empty")).toBeUndefined();
    expect(texts(renderer.container)).not.toContain("No order history");

    const button = query(renderer.container, "history-orders-error-retry");
    expect(button?.props.accessibilityLabel).toBe("Retry loading order history");
    await act(async () => renderer.unmount());
  });

  it("三张表各说各的：文案与 testID 按表分叉", async () => {
    const trades = await render({ kind: "error", retry, isRetrying: false }, "tradeHistory");
    expect(alertIn(trades.container, "history-trades-error")?.props.children).toBe(
      "We couldn’t load your trade history.",
    );
    expect(query(trades.container, "history-orders-error")).toBeUndefined();
    await act(async () => trades.unmount());

    const funding = await render({ kind: "ready", rows: [] }, "fundingHistory");
    expect(query(funding.container, "history-funding-empty")?.props.children).toBe(
      "No funding history",
    );
    await act(async () => funding.unmount());
  });

  it("点 Retry 触发契约的重取；重试中 disabled 且不再触发（单飞）", async () => {
    const renderer = await render({ kind: "error", retry, isRetrying: false });
    await act(async () => query(renderer.container, "history-orders-error-retry")?.props.onPress());
    expect(retry).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());

    const retrying = await render({ kind: "error", retry, isRetrying: true });
    const button = query(retrying.container, "history-orders-error-retry");
    expect(button?.props.disabled).toBe(true);
    // 进行中走独立 live region 文本：按钮的 accessibilityLabel 会盖掉它自己的子文本。
    expect(query(retrying.container, "history-orders-error-retry-status")).toBeDefined();
    await act(async () => retrying.unmount());
  });

  it("ready + 有行只渲染行，不出错误 / 刷新失败提示", async () => {
    const renderer = await render({ kind: "ready", rows: ["a", "b"] });

    expect(query(renderer.container, "row-a")).toBeDefined();
    expect(query(renderer.container, "row-b")).toBeDefined();
    expect(query(renderer.container, "history-orders-stale")).toBeUndefined();
    expect(query(renderer.container, "history-orders-stale-retry")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("degraded 保留整批 stale rows，并明确说明刷新失败 + 给 Retry", async () => {
    const renderer = await render({
      kind: "degraded",
      rows: ["a", "b"],
      retry,
      isRetrying: false,
    });

    expect(query(renderer.container, "row-a")).toBeDefined();
    expect(query(renderer.container, "row-b")).toBeDefined();
    expect(alertIn(renderer.container, "history-orders-stale")?.props.children).toBe(
      "Couldn’t refresh. Showing the results that loaded earlier.",
    );
    expect(query(renderer.container, "history-orders-stale-retry")).toBeDefined();
    await act(async () => renderer.unmount());
  });

  it("重试进行中 stale rows 不被清空", async () => {
    const renderer = await render({ kind: "degraded", rows: ["a"], retry, isRetrying: true });

    expect(query(renderer.container, "row-a")).toBeDefined();
    expect(query(renderer.container, "history-orders-stale-retry-status")).toBeDefined();
    expect(query(renderer.container, "history-orders-stale-retry")?.props.disabled).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("degraded + 零行不再印 `No … history`（那会和刷新失败提示互相打脸）", async () => {
    // 上次成功时就是空的、这次没刷上——此时唯一诚实的说法是「没刷新成功」，
    // 不是「你没有历史」。
    const renderer = await render({ kind: "degraded", rows: [], retry, isRetrying: false });

    expect(query(renderer.container, "history-orders-stale")).toBeDefined();
    expect(query(renderer.container, "history-orders-empty")).toBeUndefined();
    expect(texts(renderer.container)).not.toContain("No order history");
    await act(async () => renderer.unmount());
  });

  it("ready / degraded 挂 `-resolved` 锚点，loading / error / unavailable 不挂", async () => {
    // Maestro 的失败态断言全是 assertNotVisible；没有正向锚点的话「整屏什么都没渲染」也全绿。
    const ready = await render({ kind: "ready", rows: [] });
    expect(query(ready.container, "history-orders-resolved")).toBeDefined();
    await act(async () => ready.unmount());

    const loading = await render({ kind: "loading" });
    expect(query(loading.container, "history-orders-resolved")).toBeUndefined();
    await act(async () => loading.unmount());

    const failed = await render({ kind: "error", retry, isRetrying: false });
    expect(query(failed.container, "history-orders-resolved")).toBeUndefined();
    await act(async () => failed.unmount());
  });

  it("unavailable 不给 Retry（永远无效的按钮比没有更糟），也不冒充空历史", async () => {
    const renderer = await render({ kind: "unavailable" });

    expect(
      renderer.container.queryAll((element) => element.props.accessibilityRole === "button"),
    ).toHaveLength(0);
    expect(query(renderer.container, "history-orders-empty")).toBeUndefined();
    await act(async () => renderer.unmount());
  });
});

// 统一 30 行窗口的反馈（SIGLA-517）。
describe("历史表的窗口与筛选反馈（SIGLA-517）", () => {
  it("被截断时印出当前展示数与匹配总数", async () => {
    const renderer = await render(
      { kind: "ready", rows: ["a"] },
      "orderHistory",
      windowModel({ visibleCount: 30, matchingCount: 128, isTruncated: true }),
    );

    const notice = query(renderer.container, "history-orders-truncated");
    expect(notice && texts(notice)).toEqual(["Showing 30 of 128 matching records"]);
    await act(async () => renderer.unmount());
  });

  it("没被截断就不印提示——印了等于暗示还有看不见的行", async () => {
    const renderer = await render(
      { kind: "ready", rows: ["a"] },
      "orderHistory",
      windowModel({ visibleCount: 1, matchingCount: 1 }),
    );

    expect(query(renderer.container, "history-orders-truncated")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("筛完零命中另出一条按表区分的文案 + 清除入口，且不冒充真实空历史（SIGLA-828）", async () => {
    const orders = await render(
      { kind: "ready", rows: [] },
      "orderHistory",
      windowModel({ isFilteredEmpty: true }),
    );

    expect(query(orders.container, "history-orders-empty")).toBeUndefined();
    expect(query(orders.container, "history-orders-filtered-empty")?.props.children).toBe(
      "No orders match these filters",
    );
    await act(async () =>
      query(orders.container, "history-orders-filtered-empty-clear")?.props.onPress(),
    );
    expect(onClearFilters).toHaveBeenCalledTimes(1);
    await act(async () => orders.unmount());

    const trades = await render(
      { kind: "ready", rows: [] },
      "tradeHistory",
      windowModel({ isFilteredEmpty: true }),
    );
    expect(query(trades.container, "history-trades-filtered-empty")?.props.children).toBe(
      "No trades match these filters",
    );
    await act(async () => trades.unmount());

    const funding = await render(
      { kind: "ready", rows: [] },
      "fundingHistory",
      windowModel({ isFilteredEmpty: true }),
    );
    expect(query(funding.container, "history-funding-filtered-empty")?.props.children).toBe(
      "No funding payments match these filters",
    );
    await act(async () => funding.unmount());
  });

  it("账户真实零历史仍走原来的空态，不给清除入口", async () => {
    const renderer = await render({ kind: "ready", rows: [] }, "orderHistory", windowModel());

    expect(query(renderer.container, "history-orders-empty")?.props.children).toBe(
      "No order history",
    );
    expect(query(renderer.container, "history-orders-filtered-empty")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("失败态不印任何窗口计数（那一屏根本没有匹配集可言）", async () => {
    const renderer = await render(
      { kind: "error", retry, isRetrying: false },
      "orderHistory",
      windowModel({ visibleCount: 0, matchingCount: 0 }),
    );

    expect(query(renderer.container, "history-orders-truncated")).toBeUndefined();
    expect(query(renderer.container, "history-orders-filtered-empty")).toBeUndefined();
    await act(async () => renderer.unmount());
  });
});
