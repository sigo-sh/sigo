// 账户活动筛选 / 排序 / 聚合控件（SIGLA-517；Open Orders 面 SIGLA-513）。判据：
//   ① 当前条件、排序 key 与方向**可见且可读屏**（chip 上印值 + accessibilityValue）；
//   ② 每张表只提供它该有的筛选轴（Funding 没有 Type / Role / Aggregate）；
//   ③ 排序：新 key 从升序起，同 key 再选切降序（走内核的 `nextAccountActivityOrdering`）；
//   ④ `Active` 只在真有当前市场时出现——否则那是一个永远筛不出行的死选项；
//   ⑤ 有生效筛选才出「清除」入口；
//   ⑥ 选项 sheet 由控件条自持（SIGLA-1917，真 `Sheet` + 原生替身）：选中即回写并关闭，取消不回写。
import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  AccountActivityFilterableTableKey,
  AccountActivityMarketOption,
} from "@sigla/portfolio";
import { DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES } from "@sigla/portfolio/testing";

import { nativeSheetFake } from "../../ui/testing";
import { ActivityFilterBar } from "./ActivityFilterBar";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
  useWindowDimensions: () => ({ height: 800, width: 390 }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: { message?: string } | string) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? ""),
  }),
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("../feedback/feedback", () => ({
  notify: () => undefined,
  connectFeedbackSheetGate: () => undefined,
}));
vi.mock("../theme/ThemeScope", () => ({
  ThemeScope: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("../../ui", async () => {
  const { Checkbox } = await vi.importActual<typeof import("../../ui")>(
    "../../ui/primitives/checkbox/Checkbox",
  );
  const { MarketListEmpty } = await vi.importActual<typeof import("../../ui")>(
    "../../ui/primitives/market-list-empty/MarketListEmpty",
  );
  return {
    Icon: "Ionicons",
    ...(await vi.importActual("../../ui/infra/sheet/nativeSheetMetrics")),
    Checkbox,
    Chip: (await vi.importActual<typeof import("../../ui")>("../../ui/primitives/chip/Chip")).Chip,
    MarketListEmpty,
    // 搜索框用真原语（同 MarketPickerSheet.test.tsx 口径）：本文件要断言它的过滤行为，
    // 底下的 nativewind 依赖由上面的 vi.mock 挡掉。
    ...(await vi.importActual("../../ui/patterns/search-field/SearchField")),
    ...(await vi.importActual("../../ui/infra/sheet/Sheet")),
    ...(await vi.importActual("../../ui/infra/sheet/useSheet")),
    ...(await vi.importActual("../../ui/infra/sheet/SheetScrollView")),
    // 顶栏只断言标题文案；玻璃圆 / 关闭走 SheetHeader 自己的测试。
    SheetHeader: "SheetHeader",
  };
});

const onChange = vi.fn();
const onClearFilters = vi.fn();

const MARKET_OPTIONS: ReadonlyArray<AccountActivityMarketOption> = [
  { value: "market:perp:BTC", label: "BTC-USDC" },
  { value: "market:perp:ETH", label: "ETH-USDC" },
  { value: "market:spot:@1", label: "HYPE/USDC" },
];

function query(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

function textOf(element: TestInstance): string {
  return element.children
    .map((child) => (typeof child === "string" ? child : textOf(child)))
    .join("");
}

async function render(options: {
  table?: AccountActivityFilterableTableKey;
  values?: Record<string, unknown>;
  hasActiveMarket?: boolean;
  hasActiveFilters?: boolean;
  flatSide?: boolean;
}) {
  const table = options.table ?? "tradeHistory";
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <ActivityFilterBar
        table={table}
        values={{
          ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables[table],
          ...options.values,
        }}
        marketOptions={MARKET_OPTIONS}
        hasActiveMarket={options.hasActiveMarket ?? true}
        hasActiveFilters={options.hasActiveFilters ?? false}
        onChange={onChange}
        onClearFilters={onClearFilters}
        flatSide={options.flatSide ?? false}
      />,
    ),
  );
  return renderer;
}

/** 点 chip 呈现控件条自持的 sheet：body 就挂在控件条子树里（原生替身懒挂载）。 */
async function openSheetOf(container: TestInstance, chipTestID: string) {
  await act(async () => query(container, chipTestID)?.props.onPress());
  // 断言面就是控件条本身；`unmount` 留空让既有用例的收尾写法不变（根由用例自己卸载）。
  return { container, unmount: () => undefined };
}

/** 控件条那只 sheet 的原生替身（同一时刻只挂一个控件条）。 */
function filterSheet() {
  const sheets = nativeSheetFake
    .sheets()
    .filter((sheet) => sheet.testID?.endsWith("-filter-native-sheet"));
  const sheet = sheets[0];
  if (sheet === undefined) throw new Error("filter sheet not mounted");
  return sheet;
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => nativeSheetFake.reset());

describe("History 筛选控件", () => {
  it("筛选条左右留页边距，chip 不贴屏幕边", async () => {
    const renderer = await render({});
    const scroller = renderer.container.queryAll((element) => element.type === "ScrollView")[0];
    expect(scroller?.props.contentContainerClassName).toContain("px-gutter");
    await act(async () => renderer.unmount());
  });

  it("chip 印出当前值，并把轴名与值分别交给读屏", async () => {
    const renderer = await render({ values: { role: "maker" } });

    const chip = query(renderer.container, "history-trades-filter-role");
    expect(chip?.props.accessibilityLabel).toBe("Role");
    expect(chip?.props.accessibilityValue).toEqual({ text: "Maker" });
    await act(async () => renderer.unmount());
  });

  it("Trade History 有 Type / Side / Role / Market / Aggregate 五个入口，没有 Sort（SIGLA-828）", async () => {
    const renderer = await render({});

    for (const axis of ["type", "side", "role", "market", "aggregate"]) {
      expect(query(renderer.container, `history-trades-filter-${axis}`)).toBeDefined();
    }
    expect(query(renderer.container, "history-trades-filter-sort")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("Funding History 只有 Side / Market——没有 Type / Role / Aggregate / Sort（SIGLA-828）", async () => {
    const renderer = await render({ table: "fundingHistory" });

    expect(query(renderer.container, "history-funding-filter-side")).toBeDefined();
    expect(query(renderer.container, "history-funding-filter-market")).toBeDefined();
    expect(query(renderer.container, "history-funding-filter-type")).toBeUndefined();
    expect(query(renderer.container, "history-funding-filter-role")).toBeUndefined();
    expect(query(renderer.container, "history-funding-filter-aggregate")).toBeUndefined();
    expect(query(renderer.container, "history-funding-filter-sort")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("Order History 有 Type / Side / Market，没有 Role / Aggregate / Sort（SIGLA-828）", async () => {
    const renderer = await render({ table: "orderHistory" });

    expect(query(renderer.container, "history-orders-filter-type")).toBeDefined();
    expect(query(renderer.container, "history-orders-filter-role")).toBeUndefined();
    expect(query(renderer.container, "history-orders-filter-aggregate")).toBeUndefined();
    expect(query(renderer.container, "history-orders-filter-sort")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("Open Orders 有 Type / Side / Market / Sort——没有 Role / Aggregate（SIGLA-513；History 无 Sort 不影响它，SIGLA-828）", async () => {
    const renderer = await render({ table: "openOrders" });

    for (const axis of ["type", "side", "market", "sort"]) {
      expect(query(renderer.container, `open-orders-filter-${axis}`)).toBeDefined();
    }
    expect(query(renderer.container, "open-orders-filter-role")).toBeUndefined();
    expect(query(renderer.container, "open-orders-filter-aggregate")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("Open Orders 未筛选时 chip 印 All Pairs / All Types，其余表仍印 All（SIGLA-829，照 mockup）", async () => {
    const openOrders = await render({ table: "openOrders" });
    expect(
      query(openOrders.container, "open-orders-filter-market")?.props.accessibilityValue,
    ).toEqual({
      text: "All Pairs",
    });
    expect(
      query(openOrders.container, "open-orders-filter-type")?.props.accessibilityValue,
    ).toEqual({
      text: "All Types",
    });
    await act(async () => openOrders.unmount());

    const trades = await render({ table: "tradeHistory" });
    expect(
      query(trades.container, "history-trades-filter-market")?.props.accessibilityValue,
    ).toEqual({
      text: "All",
    });
    expect(query(trades.container, "history-trades-filter-type")?.props.accessibilityValue).toEqual(
      {
        text: "All",
      },
    );
    await act(async () => trades.unmount());
  });

  it("Type 选项按 canonical row identity 分档，选中即回写", async () => {
    const renderer = await render({});
    const sheet = await openSheetOf(renderer.container, "history-trades-filter-type");

    expect(
      sheet.container.queryAll((element) => element.type === "SheetHeader")[0]?.props.title,
    ).toBe("Type");
    for (const value of ["all", "perps", "spot", "outcomes"]) {
      expect(query(sheet.container, `history-trades-type-sheet-option-${value}`)).toBeDefined();
    }
    await act(async () =>
      query(sheet.container, "history-trades-type-sheet-option-spot")?.props.onPress(),
    );
    expect(onChange).toHaveBeenCalledWith({ type: "spot" });
    expect(filterSheet().dismissCalls).toBe(1);
    expect(query(sheet.container, "history-trades-type-sheet")).toBeUndefined();
    await act(async () => sheet.unmount());
    await act(async () => renderer.unmount());
  });

  it("下拉 / 遮罩取消不回写；再点别的 chip 换成那条轴的选项", async () => {
    const renderer = await render({});
    await openSheetOf(renderer.container, "history-trades-filter-role");
    expect(query(renderer.container, "history-trades-role-sheet")).toBeDefined();
    await act(async () => filterSheet().userDismiss());
    expect(onChange).not.toHaveBeenCalled();
    expect(query(renderer.container, "history-trades-role-sheet")).toBeUndefined();

    await openSheetOf(renderer.container, "history-trades-filter-side");
    expect(query(renderer.container, "history-trades-side-sheet")).toBeDefined();
    expect(query(renderer.container, "history-trades-role-sheet")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("Market 选项来自实际 rows；有当前市场才给 Active", async () => {
    const renderer = await render({});
    const sheet = await openSheetOf(renderer.container, "history-trades-filter-market");

    expect(query(sheet.container, "history-trades-market-sheet-option-active")).toBeDefined();
    expect(
      query(sheet.container, "history-trades-market-sheet-option-market:spot:@1"),
    ).toBeDefined();
    await act(async () => sheet.unmount());
    await act(async () => renderer.unmount());
  });

  it("持久化的市场这次没有行时，chip 印裸 key 而不是「All」，且选项里补得出来", async () => {
    // 换账户 / 这个市场本次没成交 → 它不在 marketOptions 里。退回 `All` 会让 chip
    // 一边高亮「已筛选」一边印「全部」，下面的表却是空的——用户被告知什么都没筛。
    const renderer = await render({
      values: { market: "market:perp:DOGE" },
      hasActiveFilters: true,
    });

    const chip = query(renderer.container, "history-trades-filter-market");
    expect(chip?.props.accessibilityValue).toEqual({ text: "perp:DOGE" });

    const sheet = await openSheetOf(renderer.container, "history-trades-filter-market");
    expect(
      query(sheet.container, "history-trades-market-sheet-option-market:perp:DOGE"),
    ).toBeDefined();
    await act(async () => sheet.unmount());
    await act(async () => renderer.unmount());
  });

  it("没有当前市场时不给 Active——那是一个永远筛不出行的死选项", async () => {
    const renderer = await render({ hasActiveMarket: false });
    const sheet = await openSheetOf(renderer.container, "history-trades-filter-market");

    expect(query(sheet.container, "history-trades-market-sheet-option-active")).toBeUndefined();
    expect(query(sheet.container, "history-trades-market-sheet-option-all")).toBeDefined();
    await act(async () => sheet.unmount());
    await act(async () => renderer.unmount());
  });

  it("Market sheet 带搜索框，按子串过滤，零命中印 No markets found（SIGLA-828）", async () => {
    const renderer = await render({});
    const sheet = await openSheetOf(renderer.container, "history-trades-filter-market");

    expect(query(sheet.container, "history-trades-market-sheet-search")).toBeDefined();
    expect(
      query(sheet.container, "history-trades-market-sheet-option-market:perp:ETH"),
    ).toBeDefined();

    await act(async () =>
      query(sheet.container, "history-trades-market-sheet-search")?.props.onChangeText("hype"),
    );
    expect(
      query(sheet.container, "history-trades-market-sheet-option-market:perp:ETH"),
    ).toBeUndefined();
    expect(
      query(sheet.container, "history-trades-market-sheet-option-market:spot:@1"),
    ).toBeDefined();

    await act(async () =>
      query(sheet.container, "history-trades-market-sheet-search")?.props.onChangeText("zzz"),
    );
    expect(query(sheet.container, "market-list-empty")).toBeDefined();
    await act(async () => sheet.unmount());
    await act(async () => renderer.unmount());
  });
});

describe("Deposits & Withdrawals 只有 Action 一个筛选轴（SIGLA-833）", () => {
  it("只出 Action chip——没有 Type / Side / Role / Market / Aggregate / Sort", async () => {
    const renderer = await render({ table: "transfers" });

    const chips = renderer.container
      .queryAll((element) =>
        String(element.props.testID ?? "").startsWith("history-transfers-filter-"),
      )
      .filter((element) => element.type === "Pressable")
      .map((element) => element.props.testID as string);
    expect(chips).toEqual(["history-transfers-filter-action"]);
    await act(async () => renderer.unmount());
  });

  it("未设置印 All；设置后 chip 印当前值并交给读屏", async () => {
    const unset = await render({ table: "transfers" });
    expect(
      query(unset.container, "history-transfers-filter-action")?.props.accessibilityValue,
    ).toEqual({ text: "All" });
    await act(async () => unset.unmount());

    const set = await render({ table: "transfers", values: { action: "withdrawal" } });
    const chip = query(set.container, "history-transfers-filter-action");
    expect(chip?.props.accessibilityLabel).toBe("Action");
    expect(chip?.props.accessibilityValue).toEqual({ text: "Withdrawal" });
    await act(async () => set.unmount());
  });

  it("Action sheet 照稿给 All / Deposit / Withdrawal / Transfer，选中即回写（SIGLA-1286 改三档）", async () => {
    const renderer = await render({ table: "transfers" });
    const sheet = await openSheetOf(renderer.container, "history-transfers-filter-action");

    const labels = sheet.container
      .queryAll((element) => element.props.accessibilityRole === "radio")
      .map((element) => element.props.accessibilityLabel as string);
    expect(labels).toEqual(["All", "Deposit", "Withdrawal", "Transfer"]);

    await act(async () =>
      query(sheet.container, "history-transfers-action-sheet-option-transfer")?.props.onPress(),
    );
    expect(onChange).toHaveBeenCalledWith({ action: "transfer" });
    expect(filterSheet().dismissCalls).toBe(1);
    await act(async () => sheet.unmount());
    await act(async () => renderer.unmount());
  });
});

describe("TWAP 三子表的 Market / Type / Side（SIGLA-835）", () => {
  it("只出 Type / Side / Market——没有 Role / Action / Aggregate / Sort", async () => {
    const renderer = await render({ table: "twap" });

    const chips = renderer.container
      .queryAll((element) => String(element.props.testID ?? "").startsWith("history-twap-filter-"))
      .filter((element) => element.type === "Pressable")
      .map((element) => element.props.testID as string);
    expect(chips).toEqual([
      "history-twap-filter-type",
      "history-twap-filter-side",
      "history-twap-filter-market",
    ]);
    await act(async () => renderer.unmount());
  });

  it("Type sheet 只给 All / Perps / Spot（HL TWAP 品类），选中即回写", async () => {
    const renderer = await render({ table: "twap" });
    const sheet = await openSheetOf(renderer.container, "history-twap-filter-type");

    const labels = sheet.container
      .queryAll((element) => element.props.accessibilityRole === "radio")
      .map((element) => element.props.accessibilityLabel as string);
    expect(labels).toEqual(["All", "Perps", "Spot"]);

    await act(async () =>
      query(sheet.container, "history-twap-type-sheet-option-spot")?.props.onPress(),
    );
    expect(onChange).toHaveBeenCalledWith({ type: "spot" });
    await act(async () => sheet.unmount());
    await act(async () => renderer.unmount());
  });

  it("Side 印 Long/Buy · Short/Sell，chip 值交给读屏", async () => {
    const renderer = await render({ table: "twap", values: { side: "sell" } });
    const sheet = await openSheetOf(renderer.container, "history-twap-filter-side");

    expect(query(renderer.container, "history-twap-filter-side")?.props.accessibilityValue).toEqual(
      { text: "Short/Sell" },
    );
    expect(
      sheet.container
        .queryAll((element) => element.props.accessibilityRole === "radio")
        .map((element) => element.props.accessibilityLabel as string),
    ).toEqual(["All", "Long/Buy", "Short/Sell"]);
    await act(async () => sheet.unmount());
    await act(async () => renderer.unmount());
  });
});

describe("Side 文案按表区分（SIGLA-828）", () => {
  it("Order / Trade History 印 Long/Buy · Short/Sell", async () => {
    const orders = await render({ table: "orderHistory", values: { side: "buy" } });
    expect(query(orders.container, "history-orders-filter-side")?.props.accessibilityValue).toEqual(
      { text: "Long/Buy" },
    );
    await act(async () => orders.unmount());

    const trades = await render({ values: { side: "sell" } });
    expect(query(trades.container, "history-trades-filter-side")?.props.accessibilityValue).toEqual(
      { text: "Short/Sell" },
    );
    await act(async () => trades.unmount());
  });

  it("Funding History 只印 Long · Short", async () => {
    const renderer = await render({ table: "fundingHistory", values: { side: "buy" } });
    expect(
      query(renderer.container, "history-funding-filter-side")?.props.accessibilityValue,
    ).toEqual({ text: "Long" });
    await act(async () => renderer.unmount());
  });

  it("flatSide：方向轴平铺成 All / Long / Short 三枚 Chip，点选即回写，没有下拉 chip（Vault Positions）", async () => {
    const renderer = await render({
      table: "positions",
      values: { side: "sell" },
      flatSide: true,
    });
    expect(query(renderer.container, "positions-filter-side")).toBeUndefined();
    const flat = ["all", "buy", "sell"].map((value) =>
      query(renderer.container, `positions-filter-side-${value}`),
    );
    expect(flat.map((chip) => chip?.props.accessibilityState)).toEqual([
      { selected: false, disabled: false },
      { selected: false, disabled: false },
      { selected: true, disabled: false },
    ]);
    expect(flat.map((chip) => (chip === undefined ? "" : textOf(chip)))).toEqual([
      "All",
      "Long",
      "Short",
    ]);
    await act(async () => flat[1]?.props.onPress());
    expect(onChange).toHaveBeenCalledWith({ side: "buy" });
    // 币种仍走 sheet。
    expect(query(renderer.container, "positions-filter-market")).toBeDefined();
    await act(async () => renderer.unmount());
  });

  it("Open Orders 保持旧文案 Buy · Sell（SIGLA-513 形态不变）", async () => {
    const renderer = await render({ table: "openOrders", values: { side: "buy" } });
    expect(query(renderer.container, "open-orders-filter-side")?.props.accessibilityValue).toEqual({
      text: "Buy",
    });
    await act(async () => renderer.unmount());
  });
});

describe("Open Orders 排序控件（SIGLA-513；History 三张表已不出排序 chip，SIGLA-828）", () => {
  it("Open Orders 提供 Web 同源的八个排序 key（SIGLA-513）", async () => {
    const renderer = await render({ table: "openOrders" });
    const sheet = await openSheetOf(renderer.container, "open-orders-filter-sort");

    expect(
      sheet.container.queryAll((element) => element.type === "SheetHeader")[0]?.props.title,
    ).toBe("Sort");
    for (const column of [
      "time",
      "type",
      "market",
      "direction",
      "size",
      "originalSize",
      "orderValue",
      "price",
    ]) {
      expect(query(sheet.container, `open-orders-sort-sheet-option-${column}`)).toBeDefined();
    }
    expect(
      sheet.container.queryAll((element) =>
        String(element.props.testID ?? "").startsWith("open-orders-sort-sheet-option-"),
      ),
    ).toHaveLength(8);
    await act(async () => sheet.unmount());
    await act(async () => renderer.unmount());
  });

  it("新 key 从升序起，同 key 再选切降序", async () => {
    const fresh = await render({ table: "openOrders" });
    const freshSheet = await openSheetOf(fresh.container, "open-orders-filter-sort");
    await act(async () =>
      query(freshSheet.container, "open-orders-sort-sheet-option-price")?.props.onPress(),
    );
    expect(onChange).toHaveBeenCalledWith({ ordering: { column: "price", direction: "asc" } });
    await act(async () => freshSheet.unmount());
    await act(async () => fresh.unmount());

    const sorted = await render({
      table: "openOrders",
      values: { ordering: { column: "price", direction: "asc" } },
    });
    const sortedSheet = await openSheetOf(sorted.container, "open-orders-filter-sort");
    await act(async () =>
      query(sortedSheet.container, "open-orders-sort-sheet-option-price")?.props.onPress(),
    );
    expect(onChange).toHaveBeenLastCalledWith({
      ordering: { column: "price", direction: "desc" },
    });
    await act(async () => sortedSheet.unmount());
    await act(async () => sorted.unmount());
  });

  it("当前排序 key 与方向在 chip 与 sheet 两处都可见", async () => {
    const renderer = await render({
      table: "openOrders",
      values: { ordering: { column: "size", direction: "desc" } },
    });

    expect(query(renderer.container, "open-orders-filter-sort")?.props.accessibilityValue).toEqual({
      text: "Size · Descending",
    });

    const sheet = await openSheetOf(renderer.container, "open-orders-filter-sort");
    expect(
      query(sheet.container, "open-orders-sort-sheet-option-size")?.props.accessibilityValue,
    ).toEqual({ text: "Descending" });
    await act(async () => sheet.unmount());
    await act(async () => renderer.unmount());
  });
});

describe("History Aggregate 与清除", () => {
  it("Aggregate 是勾选框（SIGLA-828），切换后把布尔回写偏好", async () => {
    const renderer = await render({});

    const row = query(renderer.container, "history-trades-filter-aggregate");
    expect(row?.props.accessibilityRole).toBe("checkbox");
    expect(row?.props.accessibilityState).toMatchObject({ checked: true });
    await act(async () => row?.props.onPress());
    expect(onChange).toHaveBeenCalledWith({ aggregate: false });
    await act(async () => renderer.unmount());
  });

  it("没有生效筛选时不出清除入口；有的时候点它调用清除", async () => {
    const clean = await render({ hasActiveFilters: false });
    expect(query(clean.container, "history-trades-clear-filters")).toBeUndefined();
    await act(async () => clean.unmount());

    const dirty = await render({ hasActiveFilters: true, values: { side: "buy" } });
    await act(async () => query(dirty.container, "history-trades-clear-filters")?.props.onPress());
    expect(onClearFilters).toHaveBeenCalledTimes(1);
    await act(async () => dirty.unmount());
  });
});
