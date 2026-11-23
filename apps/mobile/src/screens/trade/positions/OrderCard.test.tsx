// 挂单卡的执行价语义证据（SIGLA-493）：Price / Order value 只准取 `Order.executionPrice`
// 这条 published language——触发限价单显示真实 limit、触发市价单显示 `Market`，
// trigger 只归 Trigger conditions 格，两者不同值时互不覆盖。
// 反例覆盖 Stop / Take × Buy / Sell × Limit / Market，外加普通 Limit 与整仓 TP/SL 不回归。
// 另证挂单卡市场身份的切市场入口（SIGLA-512）：`OrderCardRow` 逐行把本单 canonical coin 交给
// perps 唯一写入口 `selectMarket`，普通 / trigger / 整仓 TP/SL 三类投影同一控件、同一行为。
//
// 严格照设计稿还原挂单卡（https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/src/screen-positions.jsx `OrderCard`）后本文件
// 同步改写：Reduce only / Time in force / Trigger conditions 拆成独立格；Size 折入 partial-fill 的
// 「剩余 / 原始」一体展示（不再单开 Original size 格）。方向 tag / 随单 TP/SL / 头部 Edit-Cancel
// 三块新增展示证据拆去 `OrderCardDisplay.test.tsx`（同 `modify/OrderCardEdit.test.tsx` 的拆分理由：
// 单文件逼近 500 行门槛）；Edit 的字段选择证据见 `modify/OrderCardEdit.test.tsx`。
import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type OrderFields } from "@sigla/perps";
import {
  activePerpMarketStore,
  encodeChaseCloid,
  Order,
  PerpMarket,
  selectPerpMarket,
} from "@sigla/perps/testing";
import { formatDateTime } from "@sigla/shared-kernel";

import { OrderCard, OrderCardRow } from "./OrderCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// 切市场入口走真 `selectPerpMarket`：写进程级 active-market store，订阅它记下每次真切换
// （等值 no-op 归 store，不记）。每例前把 store 摆回基线，免得上一例停的 coin 吞掉本例的切换。
const PERP_BASELINE = "SOL";
const selected: string[] = [];
selectPerpMarket(PERP_BASELINE);
activePerpMarketStore.subscribe(({ coin }) => {
  if (coin !== null && coin !== PERP_BASELINE) selected.push(coin);
});
function resetPerpSelection(): void {
  selectPerpMarket(PERP_BASELINE);
  selected.length = 0;
}

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
/** Lingui 运行时替身：宏展开后只剩 `_(descriptor)`，取源文本并展开 ICU 单花括号占位符。 */
function translate(
  descriptor: { message?: string; id?: string; values?: Record<string, unknown> } | string,
): string {
  if (typeof descriptor === "string") return descriptor;
  const message = descriptor.message ?? descriptor.id ?? "";
  const values = descriptor.values ?? {};
  return message.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? String(values[key]) : whole,
  );
}
// 当前应用 locale 的可变替身：创建时间格必须跟着它变（SIGLA-511），故按用例改写后再渲染。
const localeRef = vi.hoisted(() => ({ current: "en-US" }));
vi.mock("@lingui/react", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({
    _: translate,
    i18n: { _: translate, locale: localeRef.current },
    t: translate,
  }),
}));
vi.mock("../../../platform/asset-branding/identity", () => ({
  currentPerpAssetLogoIdentity: () => ({ kind: "perp" }),
}));
vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/primitives/grid-cell/GridCell")),
  ...(await vi.importActual("../../../ui/primitives/card-button/CardButton")),
  Coin: "Coin",
  Icon: "Ionicons",
  Tag: "Tag",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));

const BTC = new PerpMarket({
  coin: "BTC",
  assetIndex: 1,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

function order(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 58948658568,
    coin: "BTC",
    side: "buy",
    limitPrice: "60000",
    size: "0.001",
    originalSize: "0.001",
    timestamp: 1_770_000_000_000,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
    ...overrides,
  });
}

/** 触发单（trigger ≠ limit 反例）：真实 limit 50000、trigger 90000，绝不可互相顶替。 */
function triggerOrder(orderType: string, side: "buy" | "sell"): Order {
  return order({
    orderType,
    side,
    triggerCondition: side === "buy" ? "Price above 90000" : "Price below 90000",
    triggerPrice: "90000",
    // Stop/Take Market 的 limitPx 是协议滑点保护价，不是成交价——同样不许出现在 Price。
    limitPrice: "50000",
    tif: null,
  });
}

function renderCard(
  o: Order,
  market: PerpMarket | undefined,
  extras: {
    onEdit?: (() => void) | undefined;
    cancelPending?: boolean;
    onViewAttachedTpsl?: () => void;
    leverage?: number;
  } = {},
) {
  const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
  act(() => {
    renderer.render(
      <OrderCard
        order={o}
        market={market}
        leverage={extras.leverage}
        last
        cancelDisabled={false}
        cancelPending={extras.cancelPending ?? false}
        onCancel={() => undefined}
        onEdit={extras.onEdit}
        onSelectMarket={() => undefined}
        onViewAttachedTpsl={extras.onViewAttachedTpsl}
      />,
    );
  });
  return renderer;
}

/** 取某个网格单元格的值文本（GridCell 内第 2 个 Text 是值）。 */
function cellValue(container: TestInstance, testID: string): string {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const cell = matches[0];
  if (cell === undefined) throw new Error(`Missing testID: ${testID}`);
  const texts = cell.queryAll(
    (element) => element.type === "Text" && typeof element.props.children === "string",
  );
  const value = texts[1];
  if (value === undefined) throw new Error(`Missing value text: ${testID}`);
  return String(value.props.children);
}

/** 头部时间戳（SIGLA-511 挪出网格后是卡内独立一行）与随单 TP/SL 复合值文本共用同一套「按 testID 取值」口径。 */
function textValue(container: TestInstance, testID: string): string {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return String(match.props.children);
}

function cells(o: Order): { price: string; orderValue: string; trigger: string } {
  const renderer = renderCard(o, BTC);
  const result = {
    price: cellValue(renderer.container, `order-price-${o.oid}`),
    orderValue: cellValue(renderer.container, `order-value-${o.oid}`),
    trigger: cellValue(renderer.container, `order-trigger-${o.oid}`),
  };
  act(() => renderer.unmount());
  return result;
}

describe("OrderCard 执行价语义（SIGLA-493）", () => {
  it.each([
    ["Stop Limit", "buy"],
    ["Stop Limit", "sell"],
    ["Take Profit Limit", "buy"],
    ["Take Profit Limit", "sell"],
  ] as const)(
    "%s %s：Price 显示真实 limit，Trigger Conditions 独立显示 trigger",
    (orderType, side) => {
      expect(cells(triggerOrder(orderType, side))).toEqual({
        price: "$50,000",
        orderValue: "$50.00",
        trigger: "Trigger $90,000",
      });
    },
  );

  it.each([
    ["Stop Market", "buy"],
    ["Stop Market", "sell"],
    ["Take Profit Market", "buy"],
    ["Take Profit Market", "sell"],
  ] as const)("%s %s：Price 与 Order Value 均为 Market，保护价不外泄", (orderType, side) => {
    expect(cells(triggerOrder(orderType, side))).toEqual({
      price: "Market",
      orderValue: "Market",
      trigger: "Trigger $90,000",
    });
  });

  it("整仓 trigger-market：Price=Market、Size=Close Position、Order Value=—", () => {
    const o = order({
      oid: 58949541929,
      orderType: "Stop Market",
      triggerCondition: "Price above 90000",
      triggerPrice: "90000",
      limitPrice: "92000",
      size: "0",
      originalSize: "0",
      reduceOnly: true,
      isPositionTpsl: true,
      tif: null,
    });

    expect(cells(o)).toEqual({
      price: "Market",
      orderValue: "—",
      trigger: "Trigger $90,000",
    });
    const renderer = renderCard(o, BTC);
    expect(cellValue(renderer.container, `order-size-${o.oid}`)).toBe("Close Position");
    act(() => renderer.unmount());
  });

  it("普通 Limit 不回归：真实 limit + 可计算 Order Value（均带 $）+ Trigger Conditions=N/A", () => {
    const o = order();
    const renderer = renderCard(o, BTC);

    expect(cellValue(renderer.container, `order-price-${o.oid}`)).toBe("$60,000");
    expect(cellValue(renderer.container, `order-value-${o.oid}`)).toBe("$60.00");
    expect(cellValue(renderer.container, `order-trigger-${o.oid}`)).toBe("N/A");
    act(() => renderer.unmount());
  });

  it("无 market（查不到 assetIndex）时价格格降级为 —，不改执行语义分支", () => {
    const renderer = renderCard(triggerOrder("Stop Limit", "buy"), undefined);

    expect(cellValue(renderer.container, "order-price-58948658568")).toBe("—");
    expect(cellValue(renderer.container, "order-value-58948658568")).toBe("—");
    // 无 market 时价格格式化不了，Trigger conditions 退回原始 HL 串（不伪造格式化值）。
    expect(cellValue(renderer.container, "order-trigger-58948658568")).toBe("Price above 90000");
    act(() => renderer.unmount());
  });
});

// ── 设计稿 6 格 + 杠杆 tag（SIGLA-885）─────────────────────────────────────────
describe("OrderCard 照设计稿的网格与头部 tag（SIGLA-885）", () => {
  function tags(container: TestInstance): ReadonlyArray<string> {
    return container
      .queryAll((element) => element.type === "Tag")
      .map((element) => String(element.props.children));
  }

  it("网格恰为 6 格，Time in force 已删", () => {
    const o = order();
    const renderer = renderCard(o, BTC);
    const labels = renderer.container
      .queryAll(
        (element) => element.type === "Text" && element.props.className?.includes("text-text-3"),
      )
      .map((element) => String(element.props.children));

    expect(labels).toEqual(
      expect.arrayContaining([
        "Price",
        "Size",
        "Order Value",
        "Filled",
        "Reduce Only",
        "Trigger Conditions",
      ]),
    );
    expect(labels).not.toContain("Time in force");
    expect(
      renderer.container.queryAll((element) => element.props.testID === `order-tif-${o.oid}`),
    ).toHaveLength(0);
    act(() => renderer.unmount());
  });

  it("有杠杆 → 方向 / 类型 / `10×` 三个 tag；无杠杆只出前两个", () => {
    const withLev = renderCard(order(), BTC, { leverage: 10 });
    expect(tags(withLev.container)).toEqual(["Long", "Limit", "10×"]);
    act(() => withLev.unmount());

    const withoutLev = renderCard(order(), BTC);
    expect(tags(withoutLev.container)).toEqual(["Long", "Limit"]);
    act(() => withoutLev.unmount());
  });

  it("Chase 腿（按 cloid 解码判）Type tag 印 Chase，wire orderType 恒 Limit（SIGLA-1316）", () => {
    const startedAt = Date.UTC(2026, 0, 2);
    const cloid = encodeChaseCloid({
      startedAt,
      nonce: 1,
      totalSize: "0.001",
      szDecimals: BTC.szDecimals,
      reduceOnly: false,
      legIndex: 0,
    });
    const rendered = renderCard(order({ cloid, timestamp: startedAt + 1_000 }), BTC);
    expect(tags(rendered.container)).toEqual(["Long", "Chase"]);
    act(() => rendered.unmount());
  });
});

// ── 创建时间与 Size（SIGLA-511；折入 partial-fill 后不再单开 Original size 格）─────────────
describe("OrderCard 创建时间与 Size", () => {
  // 本地构造 → 本地格式化，断言不受运行机时区影响。month index 5 = 六月。
  const CREATED_AT = new Date(2026, 5, 10, 18, 30, 30).getTime();

  function snapshot(o: Order): { time: string; size: string; filled: string } {
    const renderer = renderCard(o, BTC);
    const result = {
      time: textValue(renderer.container, `order-time-${o.oid}`),
      size: cellValue(renderer.container, `order-size-${o.oid}`),
      filled: cellValue(renderer.container, `order-filled-${o.oid}`),
    };
    act(() => renderer.unmount());
    return result;
  }

  afterEach(() => {
    localeRef.current = "en-US";
  });

  it("fresh 普通单：本地化创建时间 + 未成交时 Size 不折原始量 + Filled 0%", () => {
    expect(snapshot(order({ timestamp: CREATED_AT }))).toEqual({
      time: formatDateTime(CREATED_AT, "en-US"),
      size: "0.00100 BTC",
      filled: "0%",
    });
  });

  it("partial fill：Size 折成「剩余 / 原始」一体展示，Filled 取 fillProgressText", () => {
    expect(
      snapshot(order({ timestamp: CREATED_AT, size: "0.001", originalSize: "0.004" })),
    ).toEqual({
      time: formatDateTime(CREATED_AT, "en-US"),
      size: "0.00100 / 0.00400 BTC",
      filled: "75%",
    });
  });

  it("modify replacement：换 oid/timestamp/origSz 后卡面全随新快照，不残留旧单值", () => {
    const before = snapshot(order({ timestamp: CREATED_AT, size: "0.004", originalSize: "0.004" }));
    const replacedAt = new Date(2026, 5, 10, 19, 45, 5).getTime();
    const after = snapshot(
      order({ oid: 58948658999, timestamp: replacedAt, size: "0.002", originalSize: "0.002" }),
    );

    expect(after).toEqual({
      time: formatDateTime(replacedAt, "en-US"),
      size: "0.00200 BTC",
      filled: "0%",
    });
    expect(after.time).not.toBe(before.time);
  });

  it("closesEntirePosition：Time 照常、Size=Close Position、Filled=0%", () => {
    const o = order({
      oid: 58949541929,
      timestamp: CREATED_AT,
      orderType: "Stop Market",
      triggerCondition: "Price above 90000",
      triggerPrice: "90000",
      limitPrice: "92000",
      size: "0",
      originalSize: "0",
      reduceOnly: true,
      isPositionTpsl: true,
      tif: null,
    });

    expect(snapshot(o)).toEqual({
      time: formatDateTime(CREATED_AT, "en-US"),
      size: "Close Position",
      filled: "0%",
    });
  });

  it("两个显式 locale：日期顺序随 locale 变（zh-CN 年在前 / en-GB 日在前），时分秒恒设备本地", () => {
    localeRef.current = "zh-CN";
    const zh = snapshot(order({ timestamp: CREATED_AT })).time;
    localeRef.current = "en-GB";
    const en = snapshot(order({ timestamp: CREATED_AT })).time;

    expect(zh).not.toBe(en);
    expect(zh.indexOf("2026")).toBeLessThan(zh.indexOf("10"));
    expect(en.indexOf("10")).toBeLessThan(en.indexOf("2026"));
    expect(zh).toContain("18:30:30");
    expect(en).toContain("18:30:30");
  });

  it("无 market 时 Size 降级为 —（不伪造 0）", () => {
    const o = order({ timestamp: CREATED_AT });
    const renderer = renderCard(o, undefined);

    expect(cellValue(renderer.container, `order-size-${o.oid}`)).toBe("—");
    expect(textValue(renderer.container, `order-time-${o.oid}`)).toBe(
      formatDateTime(CREATED_AT, "en-US"),
    );
    act(() => renderer.unmount());
  });
});

// ── 市场身份 = 切市场入口（SIGLA-512）──────────────────────────────────────────
// `OrderCard` 承载普通 / trigger / 整仓 TP/SL 三类投影，三者共用同一 market-navigation 控件；
// 选择目标由 `OrderCardRow` 逐行绑本单 `Order.coin`（不从展示名 / logo / assetIndex 反推）。
describe("OrderCard 市场身份切市场入口（SIGLA-512）", () => {
  const ETH = new PerpMarket({
    coin: "ETH",
    assetIndex: 2,
    szDecimals: 4,
    maxLeverage: 25,
    onlyIsolated: false,
    isDelisted: false,
  });
  const byCoin = new Map([
    ["BTC", BTC],
    ["ETH", ETH],
  ]);

  /** 撤单工厂替身：本 describe 只证导航，撤单动作一律不折（按钮置灰，热区互不干扰）。 */
  function cancelActionFor() {
    return undefined;
  }

  function renderRows(orders: Order[]) {
    const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
    act(() => {
      renderer.render(
        <>
          {orders.map((o, i) => (
            <OrderCardRow
              key={o.oid}
              order={o}
              market={byCoin.get(o.coin)}
              leverage={undefined}
              last={i === orders.length - 1}
              cancelActionFor={cancelActionFor as never}
              feedback={{ cancelOrder: vi.fn(), terminateTwap: vi.fn() } as never}
              onOpenSheet={vi.fn()}
            />
          ))}
        </>,
      );
    });
    return renderer;
  }

  function marketEntry(container: TestInstance, oid: number): TestInstance {
    const matches = container.queryAll((element) => element.props.testID === `order-market-${oid}`);
    expect(matches).toHaveLength(1);
    const match = matches[0];
    if (match === undefined) throw new Error(`Missing market entry: ${oid}`);
    return match;
  }

  afterEach(() => {
    resetPerpSelection();
  });

  it.each([
    ["普通 Limit", order({ oid: 1, coin: "ETH" })],
    ["trigger（Stop Limit）", order({ ...triggerOrderFields(), oid: 2, coin: "ETH" })],
    [
      "整仓 TP/SL",
      order({
        ...triggerOrderFields(),
        oid: 3,
        coin: "ETH",
        size: "0",
        originalSize: "0",
        reduceOnly: true,
        isPositionTpsl: true,
      }),
    ],
  ])("%s 投影：press 把本单 canonical coin 交给 selectMarket", (_label, o) => {
    const renderer = renderRows([o]);

    act(() => marketEntry(renderer.container, o.oid).props.onPress());

    expect(selected).toEqual(["ETH"]);
    act(() => renderer.unmount());
  });

  it("多行：连点两个不同市场的入口依次交出各自 coin，不闭包错绑到最后一行", () => {
    const eth = order({ oid: 11, coin: "ETH" });
    const btc = order({ oid: 12, coin: "BTC" });
    const renderer = renderRows([eth, btc]);

    act(() => marketEntry(renderer.container, 11).props.onPress());
    act(() => marketEntry(renderer.container, 12).props.onPress());

    expect(selected).toEqual(["ETH", "BTC"]);
    act(() => renderer.unmount());
  });

  it("点当前同币也走同一入口：卡片不加同币分支，等值 no-op 归 store（第二下不再切）", () => {
    const renderer = renderRows([order({ oid: 13, coin: "BTC" })]);

    act(() => marketEntry(renderer.container, 13).props.onPress());
    act(() => marketEntry(renderer.container, 13).props.onPress());

    expect(selected).toEqual(["BTC"]);
    expect(activePerpMarketStore.getState().coin).toBe("BTC");
    act(() => renderer.unmount());
  });

  it("market 未解析：不发布可点击入口，未知 coin 不进 canonical selection", () => {
    const renderer = renderRows([order({ oid: 14, coin: "WIF" })]);

    const entry = marketEntry(renderer.container, 14);
    expect(entry.type).toBe("Text");
    expect(entry.props.accessibilityRole).toBeUndefined();
    expect(entry.props.onPress).toBeUndefined();
    expect(entry.props.children).toBe("WIF-USD");
    expect(selected).toEqual([]);
    act(() => renderer.unmount());
  });

  it("入口 a11y 名取已解析 PerpMarket 的 displayName，不取订单 coin 原文", () => {
    const renderer = renderRows([order({ oid: 15, coin: "ETH" })]);

    const entry = marketEntry(renderer.container, 15);
    expect(entry.props.accessibilityRole).toBe("button");
    expect(entry.props.accessibilityLabel).toBe("Switch to ETH-USDC");
    act(() => renderer.unmount());
  });

  it("导航热区不吞行内 Cancel：撤单按钮不在入口子树内", () => {
    const renderer = renderRows([order({ oid: 16, coin: "ETH" })]);

    const entry = marketEntry(renderer.container, 16);
    expect(entry.queryAll((element) => element.props.testID === "order-cancel-16")).toHaveLength(0);
    act(() => renderer.unmount());
  });
});

/** trigger 单的差异字段（本文件 `triggerOrder` 固定 BTC，此处按 coin 复用其语义）。 */
function triggerOrderFields(): Partial<OrderFields> {
  return {
    orderType: "Stop Limit",
    triggerCondition: "Price above 90000",
    triggerPrice: "90000",
    limitPrice: "50000",
    tif: null,
  };
}
