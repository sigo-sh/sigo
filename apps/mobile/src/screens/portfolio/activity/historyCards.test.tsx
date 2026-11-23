// History 屏 TWAP History 卡（SIGLA-515 Reduce Only 判据 + SIGLA-834 照 mockup 重排）：
// 卡片只消费 `@sigla/portfolio` 发布的 `PortfolioTwapHistoryActivityRow`，在所有历史状态下都印出
// 带标签的 Yes / No，且不与同为 Yes/No 的 Randomize 串位。内核发的 `"Yes" | "No"` 与状态是稳定令牌
// 不是展示串——标签和值都得过 i18n，否则非英文 locale 会渲染成半截译文（`只减仓 / Yes`），
// 与交易页 Active TWAP 卡自相矛盾。
import { act } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  PortfolioOrderHistoryActivityRow,
  PortfolioTradeActivityRow,
  PortfolioTwapHistoryActivityRow,
} from "@sigla/portfolio";

import { OrderHistoryCard, TradeCard, TwapHistoryCard } from "./historyCards";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({ hideBalances: vi.fn(() => false) }));

vi.mock("react-native", () => ({
  Linking: { openURL: vi.fn() },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#6b7280" }),
}));
// Hide Balances 用真值（由各用例经 mocks.hideBalances 驱动，ADR-0137/SIGLA-1278）。
vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/trade-settings")>()),
  useHideBalances: () => mocks.hideBalances(),
}));
// Skeleton 读系统减弱动效（SIGLA-695），真 reanimated 在 jsdom 下 import 即炸 → 走替身 kit。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("../../../ui", async () => {
  const { Skeleton, SkeletonBlocks } = await vi.importActual<typeof import("../../../ui")>(
    "../../../ui/primitives/skeleton/Skeleton",
  );
  const { skeletonSlotKeys } = await vi.importActual<typeof import("../../../ui")>(
    "../../../ui/primitives/skeleton/skeletonSlotKeys",
  );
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
    Coin: "Coin",
    Skeleton,
    SkeletonBlocks,
    skeletonSlotKeys,
  };
});

beforeEach(() => {
  mocks.hideBalances.mockReturnValue(false);
});

const i18n = setupI18n({ locale: "en", messages: { en: {} } });
// 译文按 msgid 哈希建键（generateMessageId("Yes"/"No")），空 catalog 才回落英文源串。
const zhI18n = setupI18n({
  locale: "zh",
  messages: {
    zh: { l75CjT: "是", "1UzENP": "否" },
  },
});

function twapHistoryRow(
  overrides: Partial<PortfolioTwapHistoryActivityRow> = {},
): PortfolioTwapHistoryActivityRow {
  return {
    id: "twap-hist-17470-1756636800000",
    coin: "BTC",
    market: "BTC-USDC",
    direction: "Long",
    directionSide: "long",
    totalSizeValue: "0.00200",
    executedSizeValue: "0.00100",
    averagePriceValue: "50,000",
    totalRuntime: "08:50:00",
    triggerPriceValue: null,
    maxMinPriceValue: null,
    randomize: "Yes",
    reduceOnly: "No",
    status: "terminated",
    time: "31/08/2026 - 18:00:00",
    type: "perps",
    side: "buy",
    marketKey: "perp:BTC",
    marketLabel: "BTC-USDC",
    ...overrides,
  };
}

/** 按渲染顺序收集全部 Text 叶子文本——标签与值相邻即证明二者成对。 */
function texts(container: TestInstance): ReadonlyArray<string> {
  return container
    .queryAll((element) => element.type === "Text")
    .flatMap((element) => {
      const children: unknown = element.props.children;
      return (Array.isArray(children) ? children : [children]).filter(
        (child): child is string => typeof child === "string",
      );
    });
}

async function renderCardTree(row: PortfolioTwapHistoryActivityRow, locale = i18n) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <I18nProvider i18n={locale}>
        <TwapHistoryCard row={row} first />
      </I18nProvider>,
    ),
  );
  return renderer.container;
}

async function renderCard(row: PortfolioTwapHistoryActivityRow, locale = i18n) {
  return texts(await renderCardTree(row, locale));
}

describe("TwapHistoryCard 的 Reduce Only", () => {
  it("RO No 的记录印出 Reduce Only = No", async () => {
    const rendered = await renderCard(twapHistoryRow({ reduceOnly: "No" }));

    expect(valueOf(rendered, "Reduce Only")).toBe("No");
  });

  it("RO Yes 的记录印出 Reduce Only = Yes", async () => {
    const rendered = await renderCard(twapHistoryRow({ reduceOnly: "Yes" }));

    expect(valueOf(rendered, "Reduce Only")).toBe("Yes");
  });

  it("Reduce Only 与 Randomize 取反值时各归各位（不串位）", async () => {
    const rendered = await renderCard(twapHistoryRow({ reduceOnly: "Yes", randomize: "No" }));

    expect(valueOf(rendered, "Reduce Only")).toBe("Yes");
    expect(valueOf(rendered, "Randomize")).toBe("No");
  });

  it("值跟着 locale 走：zh 下渲染译文而不是内核发的英文令牌", async () => {
    const yes = await renderCard(twapHistoryRow({ reduceOnly: "Yes" }), zhI18n);
    expect(valueOf(yes, "Reduce Only")).toBe("是");

    const no = await renderCard(twapHistoryRow({ reduceOnly: "No", randomize: "Yes" }), zhI18n);
    expect(valueOf(no, "Reduce Only")).toBe("否");
    expect(no).not.toContain("No");
  });

  it("Finished / Activated / Error 等历史状态同样带 Reduce Only", async () => {
    for (const [status, label] of [
      ["finished", "Finished"],
      ["activated", "Activated"],
      ["error", "Error"],
    ] as const) {
      const rendered = await renderCard(twapHistoryRow({ status, reduceOnly: "Yes" }));

      expect(rendered).toContain(label);
      expect(valueOf(rendered, "Reduce Only")).toBe("Yes");
    }
  });
});

describe("TwapHistoryCard 照 mockup 的卡片版式（SIGLA-834）", () => {
  it("无币圆；表头 market · direction · TWAP，下一行 time", async () => {
    const container = await renderCardTree(twapHistoryRow());
    const rendered = texts(container);

    expect(container.queryAll((el) => el.type === "Coin")).toHaveLength(0);
    expect(rendered).toContain("BTC-USDC");
    expect(rendered).toContain("Long");
    expect(rendered.some((text) => text.includes("TWAP"))).toBe(true);
    expect(rendered).toContain("31/08/2026 - 18:00:00");
  });

  it("状态颜色照稿：Finished=涨色，Activated=常规前景色，Untriggered=次色，其余弱化", async () => {
    const statusClass = async (
      status: PortfolioTwapHistoryActivityRow["status"],
      label: string,
    ) => {
      const container = await renderCardTree(twapHistoryRow({ status }));
      return container.queryAll((el) => el.type === "Text" && el.props.children === label)[0]?.props
        .className as string | undefined;
    };

    expect(await statusClass("finished", "Finished")).toContain("text-long");
    expect(await statusClass("activated", "Activated")).toContain("text-foreground");
    expect(await statusClass("terminated", "Terminated")).toContain("text-text-3");
    expect(await statusClass("error", "Error")).toContain("text-text-3");
    // HL `waitingForTrigger` = 稿里的 Untriggered（testnet 实测状态，官方文档未列）。
    expect(await statusClass("waitingForTrigger", "Untriggered")).toMatch(
      /text-muted-foreground(?!-)/,
    );
    expect(await statusClass("stopped", "Stopped")).toContain("text-text-3");
    expect(await statusClass("unknown", "Unknown")).toContain("text-text-3");
  });

  it("带触发条件的母单印出 Trigger Price / Max·Min Price，不弱化", async () => {
    const container = await renderCardTree(
      twapHistoryRow({ triggerPriceValue: "2,473.6", maxMinPriceValue: "2,473.7" }),
    );
    const rendered = texts(container);

    expect(valueOf(rendered, "Trigger Price")).toBe("2,473.6");
    expect(valueOf(rendered, "Max / Min Price")).toBe("2,473.7");
    const trigger = container.queryAll(
      (el) => el.type === "Text" && el.props.children === "2,473.6",
    )[0];
    expect(trigger?.props.className).toContain("text-foreground");
  });

  it("KV 照稿顺序与取值，单位进标签", async () => {
    const rendered = await renderCard(twapHistoryRow({ reduceOnly: "Yes", randomize: "No" }));

    const labels = [
      "Total Size (BTC)",
      "Executed Size (BTC)",
      "Average Price",
      "Total Runtime",
      "Trigger Price",
      "Max / Min Price",
      "Reduce Only",
      "Randomize",
    ];
    expect(labels.map((label) => rendered.indexOf(label))).toEqual(
      [...labels.map((label) => rendered.indexOf(label))].sort((x, y) => x - y),
    );
    expect(labels.map((label) => valueOf(rendered, label))).toEqual([
      "0.00200",
      "0.00100",
      "50,000",
      "08:50:00",
      "--",
      "--",
      "Yes",
      "No",
    ]);
  });

  it("零成交：Executed Size / Average Price 印占位并弱化", async () => {
    const container = await renderCardTree(
      twapHistoryRow({ executedSizeValue: null, averagePriceValue: null }),
    );
    const dashes = container.queryAll((el) => el.type === "Text" && el.props.children === "--");

    // Executed Size / Average Price / Trigger Price / Max·Min Price 四处占位，全部弱化。
    expect(dashes).toHaveLength(4);
    for (const dash of dashes) expect(dash.props.className).toContain("text-text-3");
  });
});

// Order History 卡照 mockup 重排（SIGLA-830）：无币圆，表头 `coin · direction · type / time` +
// 右侧彩色状态文字，字段区改单列 KV 列表；Price/Size/Filled Size/Order Value 恒渲染（无值走占位），
// Reduce Only / Trigger Conditions / TP·SL 仅在内核发的对应 `*Value` 非空时才渲染整行。
function orderHistoryRow(
  overrides: Partial<PortfolioOrderHistoryActivityRow> = {},
): PortfolioOrderHistoryActivityRow {
  return {
    id: "order-17470-1756636800000-filled",
    time: "31/08/2026 - 18:00:00",
    type: "Limit",
    coin: "SOL",
    market: "SOL-USDC",
    direction: "Long",
    directionSide: "long",
    size: "12.00 SOL",
    filledSize: "11.50 SOL",
    orderValue: "2,400.00 USDC",
    price: "200",
    reduceOnly: "No",
    triggerCondition: "N/A",
    tpsl: "--",
    status: "Filled",
    statusReason: null,
    rawStatus: "filled",
    orderId: "17470",
    quoteAsset: "USDC",
    priceValue: "200",
    sizeValue: "12.00",
    filledSizeValue: "11.50",
    orderValueCell: { kind: "value", value: "2,400.00" },
    triggerConditionValue: null,
    tpslValue: null,
    ...overrides,
  };
}

async function renderOrderHistoryCardTree(row: PortfolioOrderHistoryActivityRow, locale = i18n) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <I18nProvider i18n={locale}>
        <OrderHistoryCard row={row} first />
      </I18nProvider>,
    ),
  );
  return renderer.container;
}

async function renderOrderHistoryCard(row: PortfolioOrderHistoryActivityRow, locale = i18n) {
  return texts(await renderOrderHistoryCardTree(row, locale));
}

/**
 * 标签紧邻其值（`KVRow` 先印标签后印值）——用相邻关系证明值没有串到别的标签下。
 * `from` 用来跳过同名的非标签文本。
 */
function valueOf(rendered: ReadonlyArray<string>, label: string, from = 0): string | undefined {
  const labelIndex = rendered.indexOf(label, from);
  return labelIndex < 0 ? undefined : rendered[labelIndex + 1];
}

describe("OrderHistoryCard 照 mockup 的卡片版式（SIGLA-830）", () => {
  it("无币圆", async () => {
    const container = await renderOrderHistoryCardTree(orderHistoryRow());

    expect(container.queryAll((el) => el.type === "Coin")).toHaveLength(0);
  });

  it("表头：market · direction · type，下一行 time", async () => {
    const rendered = await renderOrderHistoryCard(orderHistoryRow());

    // 用 market 而非裸 coin：同名基础资产的现货/永续行不能撞成一样的表头（SIGLA-517）。
    expect(rendered).toContain("SOL-USDC");
    expect(rendered).not.toContain("SOL");
    expect(rendered).toContain("Long");
    expect(rendered.some((text) => text.includes("Limit"))).toBe(true);
    expect(rendered).toContain("31/08/2026 - 18:00:00");
  });

  it("状态颜色照稿：Filled=涨色，Open=常规前景色，Canceled/Rejected 弱化", async () => {
    const findStatus = (container: TestInstance, label: string) =>
      container.queryAll((el) => el.type === "Text" && el.props.children === label)[0];

    const filled = await renderOrderHistoryCardTree(orderHistoryRow({ status: "Filled" }));
    expect(findStatus(filled, "Filled")?.props.className).toContain("text-long");

    const open = await renderOrderHistoryCardTree(orderHistoryRow({ status: "Open" }));
    expect(findStatus(open, "Open")?.props.className).toContain("text-foreground");

    const canceled = await renderOrderHistoryCardTree(orderHistoryRow({ status: "Canceled" }));
    expect(findStatus(canceled, "Canceled")?.props.className).toContain("text-text-3");

    const rejected = await renderOrderHistoryCardTree(orderHistoryRow({ status: "Rejected" }));
    expect(findStatus(rejected, "Rejected")?.props.className).toContain("text-text-3");

    // SIGLA-1243：官方主状态新增三种（Triggered 不再折成 Filled）
    const triggered = await renderOrderHistoryCardTree(orderHistoryRow({ status: "Triggered" }));
    expect(findStatus(triggered, "Triggered")?.props.className).toContain("text-text-3");

    const partial = await renderOrderHistoryCardTree(
      orderHistoryRow({ status: "Partially Filled" }),
    );
    expect(findStatus(partial, "Partially Filled")?.props.className).toContain("text-long");

    const margin = await renderOrderHistoryCardTree(orderHistoryRow({ status: "Margin Canceled" }));
    expect(findStatus(margin, "Margin Canceled")?.props.className).toContain("text-text-3");
  });

  it("字段区：Price / Size (coin) / Filled Size (coin) / Order Value (quoteAsset) / Order ID", async () => {
    const rendered = await renderOrderHistoryCard(orderHistoryRow());

    expect(valueOf(rendered, "Price")).toBe("200");
    expect(valueOf(rendered, "Size (SOL)")).toBe("12.00");
    expect(valueOf(rendered, "Filled Size (SOL)")).toBe("11.50");
    expect(valueOf(rendered, "Order Value (USDC)")).toBe("2,400.00");
    expect(valueOf(rendered, "Order ID")).toBe("17470");
  });

  it("无值语义：priceValue=null 显示内核发的 Market 字面量，其余 *Value=null 显示 --", async () => {
    const rendered = await renderOrderHistoryCard(
      orderHistoryRow({
        price: "Market",
        priceValue: null,
        filledSizeValue: null,
        orderValueCell: { kind: "none" },
      }),
    );

    expect(valueOf(rendered, "Price")).toBe("Market");
    expect(valueOf(rendered, "Filled Size (SOL)")).toBe("--");
    expect(valueOf(rendered, "Order Value (USDC)")).toBe("--");
  });

  it("触发市价单：orderValueCell=market 时 Order Value 印本地化 Market 且弱化（SIGLA-1118）", async () => {
    const container = await renderOrderHistoryCardTree(
      orderHistoryRow({ type: "Stop Market", status: "Open", orderValueCell: { kind: "market" } }),
    );

    expect(valueOf(texts(container), "Order Value (USDC)")).toBe("Market");
    const valueText = container.queryAll(
      (el) => el.type === "Text" && el.props.children === "Market",
    );
    expect(valueText.at(-1)?.props.className).toContain("text-text-3");
  });

  it("整仓 TP/SL 市价单：sizeValue 为 null，Size 印 `--`（官方现行口径，SIGLA-1244）", async () => {
    const rendered = await renderOrderHistoryCard(orderHistoryRow({ size: "--", sizeValue: null }));

    expect(valueOf(rendered, "Size (SOL)")).toBe("--");
  });
});

describe("OrderHistoryCard 的可选字段仅有值时出现（SIGLA-830）", () => {
  it("Reduce Only 仅在行发布 Yes 时出现", async () => {
    const yes = await renderOrderHistoryCard(orderHistoryRow({ reduceOnly: "Yes" }));
    expect(yes).toContain("Reduce Only");
    expect(valueOf(yes, "Reduce Only")).toBe("Yes");

    const no = await renderOrderHistoryCard(orderHistoryRow({ reduceOnly: "No" }));
    expect(no).not.toContain("Reduce Only");

    const unpublished = await renderOrderHistoryCard(orderHistoryRow({ reduceOnly: null }));
    expect(unpublished).not.toContain("Reduce Only");
  });

  it("Trigger Conditions 仅在 triggerConditionValue 非空时出现，逐字展示不重组", async () => {
    const withTrigger = await renderOrderHistoryCard(
      orderHistoryRow({ triggerConditionValue: "Price below 180.00" }),
    );
    expect(valueOf(withTrigger, "Trigger Conditions")).toBe("Price below 180.00");

    const withoutTrigger = await renderOrderHistoryCard(
      orderHistoryRow({ triggerConditionValue: null }),
    );
    expect(withoutTrigger).not.toContain("Trigger Conditions");
  });

  it("TP / SL 仅在 tpslValue 非空时出现，分别照发 TP、SL、TP/SL", async () => {
    for (const tpsl of ["TP", "SL", "TP/SL"]) {
      const rendered = await renderOrderHistoryCard(orderHistoryRow({ tpslValue: tpsl }));
      expect(valueOf(rendered, "TP / SL")).toBe(tpsl);
    }

    const none = await renderOrderHistoryCard(orderHistoryRow({ tpslValue: null }));
    expect(none).not.toContain("TP / SL");
  });

  it("Reduce Only 的值跟着 locale 走：zh 下印译文而不是内核令牌", async () => {
    const rendered = await renderOrderHistoryCard(orderHistoryRow({ reduceOnly: "Yes" }), zhI18n);

    expect(valueOf(rendered, "Reduce Only")).toBe("是");
    expect(rendered).not.toContain("Yes");
  });
});

// ── TradeCard 照 mockup 的卡片版式（SIGLA-831）───────────────────────────────
// 表头 `coin · direction / time ↗`，平仓成交右上显示 Closed PnL、开仓显示 `--`，
// Role 从卡片去掉（只留作筛选轴，`role` 字段仍在 published row 里，但不进渲染）。

function tradeRow(overrides: Partial<PortfolioTradeActivityRow> = {}): PortfolioTradeActivityRow {
  return {
    id: "fill-900001",
    time: "31/08/2026 - 18:00:00",
    coin: "SOL",
    market: "SOL-USDC",
    direction: "Open Long",
    directionSide: "long",
    role: "taker",
    price: "180.25",
    size: "1.20 SOL",
    tradeValue: "216.30 USDC",
    fee: "0.09 USDC",
    closedPnl: "0.00 USDC",
    closedPnlTone: "neutral",
    hash: "0xabc",
    hasExplorerLink: true,
    isClosing: false,
    quoteAsset: "USDC",
    feeAsset: "USDC",
    sizeValue: "1.20",
    tradeValueValue: "216.30",
    feeValue: "0.09",
    ...overrides,
  };
}

async function renderTradeCardTree(row: PortfolioTradeActivityRow, locale = i18n) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <I18nProvider i18n={locale}>
        <TradeCard row={row} first />
      </I18nProvider>,
    ),
  );
  return renderer.container;
}

async function renderTradeCard(row: PortfolioTradeActivityRow, locale = i18n) {
  return texts(await renderTradeCardTree(row, locale));
}

describe("TradeCard 照 mockup 的卡片版式（SIGLA-831）", () => {
  it("表头：market · direction（canonical 展示名，不是裸 coin），下一行 time，无币圆、无 Role 字段", async () => {
    const container = await renderTradeCardTree(tradeRow());
    const rendered = texts(container);

    expect(container.queryAll((el) => el.type === "Coin")).toHaveLength(0);
    // 用 market 而非裸 coin：同名基础资产的现货/永续行不能撞成一样的表头（SIGLA-517）。
    expect(rendered).toContain("SOL-USDC");
    expect(rendered).not.toContain("SOL");
    expect(rendered).toContain("Open Long");
    expect(rendered).toContain("31/08/2026 - 18:00:00");
    expect(rendered).not.toContain("Role");
    expect(rendered).not.toContain("Maker");
    expect(rendered).not.toContain("Taker");
  });

  it("字段区：Price / Size (coin) / Trade Value (quoteAsset) / Fee (feeAsset)，单位在标签里", async () => {
    const rendered = await renderTradeCard(tradeRow());

    expect(valueOf(rendered, "Price")).toBe("180.25");
    expect(valueOf(rendered, "Size (SOL)")).toBe("1.20");
    expect(valueOf(rendered, "Trade Value (USDC)")).toBe("216.30");
    expect(valueOf(rendered, "Fee (USDC)")).toBe("0.09");
  });

  it("手续费资产与报价资产不同时（spot/outcome）标签各自跟着对应资产", async () => {
    const rendered = await renderTradeCard(
      tradeRow({ quoteAsset: "USDC", feeAsset: "HYPE", feeValue: "0.01" }),
    );

    expect(valueOf(rendered, "Trade Value (USDC)")).toBe("216.30");
    expect(valueOf(rendered, "Fee (HYPE)")).toBe("0.01");
  });

  it("平仓成交（isClosing）显示带符号着色的 Closed PnL", async () => {
    const container = await renderTradeCardTree(
      tradeRow({ isClosing: true, closedPnl: "-12.50 USDC", closedPnlTone: "down" }),
    );
    const rendered = texts(container);

    expect(rendered).toContain("-12.50 USDC");
    // `<Trans>Closed PnL</Trans>` 渲染成子元素而非字符串叶子（同既有 Realized PnL 用例的注记），
    // 按 tone 类名断言金额那一格已换色，即证右上确实是 Closed PnL 分支而非 `--` 分支。
    const amount = container
      .queryAll((el) => el.type === "Text" && el.props.children === "-12.50 USDC")
      .at(0);
    expect(amount?.props.className).toContain("text-short");
  });

  it("开仓成交（非 isClosing）显示 --", async () => {
    const rendered = await renderTradeCard(tradeRow({ isClosing: false }));

    expect(rendered).toContain("--");
  });

  it("hasExplorerLink 为真时表头 time 可点按跳转 explorer；为假时不可点按", async () => {
    const linked = await renderTradeCardTree(tradeRow({ hasExplorerLink: true }));
    expect(linked.queryAll((el) => el.type === "Pressable")).toHaveLength(1);

    const unlinked = await renderTradeCardTree(tradeRow({ hasExplorerLink: false }));
    expect(unlinked.queryAll((el) => el.type === "Pressable")).toHaveLength(0);
  });

  it("标签跟着 locale 走：zh 下印译文而不是硬编码英文", async () => {
    // 键是 msgid 哈希（generateMessageId("Price")），与文件顶部 zhI18n 同一套写法。
    const zhPriceI18n = setupI18n({
      locale: "zh",
      messages: { zh: { a7u1N9: "价格" } },
    });

    const rendered = await renderTradeCard(tradeRow(), zhPriceI18n);

    expect(rendered).toContain("价格");
    expect(rendered).not.toContain("Price");
  });
});

// ── TradeCard Hide Balances（ADR-0137，SIGLA-1278）──────────────────────────
describe("TradeCard Hide Balances（SIGLA-1278）", () => {
  it("开启后 Closed PnL / Trade Value / Fee 只剩掩码，Closed PnL 方向色中性化", async () => {
    mocks.hideBalances.mockReturnValue(true);
    const container = await renderTradeCardTree(
      tradeRow({ isClosing: true, closedPnl: "-12.50 USDC", closedPnlTone: "down" }),
    );
    const rendered = texts(container);

    expect(rendered).not.toContain("-12.50 USDC");
    expect(rendered).not.toContain("216.30");
    expect(rendered).not.toContain("0.09");
    expect(valueOf(rendered, "Trade Value (USDC)")).toBe("••••••");
    expect(valueOf(rendered, "Fee (USDC)")).toBe("••••••");
    const masked = container.queryAll((el) => el.type === "Text" && el.props.children === "••••••");
    expect(masked.length).toBeGreaterThanOrEqual(3);
    const closedPnlAmount = masked.find((el) =>
      String(el.props.className ?? "").includes("font-bold"),
    );
    expect(closedPnlAmount?.props.className).toContain("text-foreground");
    expect(closedPnlAmount?.props.className).not.toContain("text-short");
  });

  it("关闭后恢复明文与方向色", async () => {
    mocks.hideBalances.mockReturnValue(false);
    const container = await renderTradeCardTree(
      tradeRow({ isClosing: true, closedPnl: "-12.50 USDC", closedPnlTone: "down" }),
    );
    const rendered = texts(container);

    expect(rendered).toContain("-12.50 USDC");
    expect(valueOf(rendered, "Trade Value (USDC)")).toBe("216.30");
    expect(valueOf(rendered, "Fee (USDC)")).toBe("0.09");
    const amount = container
      .queryAll((el) => el.type === "Text" && el.props.children === "-12.50 USDC")
      .at(0);
    expect(amount?.props.className).toContain("text-short");
  });

  it("开仓成交（非 isClosing）开遮罩时仍显示 --，不被遮成掩码", async () => {
    mocks.hideBalances.mockReturnValue(true);
    const rendered = await renderTradeCard(tradeRow({ isClosing: false }));

    expect(rendered).toContain("--");
  });
});
