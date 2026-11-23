// 挂单卡严格照设计稿还原后新增的展示证据（https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/src/screen-positions.jsx
// `OrderCard`）：方向 tag 改用 `directionLabel`、随单 TP/SL 单腿直出价格值分批退回 View、
// 头部 Edit/Cancel 按钮取代旧「Open」静态标签与底部满宽 Cancel。执行价语义（SIGLA-493）/
// 创建时间与 Size（SIGLA-511）/ 市场身份切市场（SIGLA-512）三条既有证据仍在 `OrderCard.test.tsx`——
// 本文件只是从那份拆出来的第二半（同 `modify/OrderCardEdit.test.tsx` 的拆分理由：单文件逼近
// 500 行门槛，且证据主题各自独立演进）。
import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type OrderFields } from "@sigla/perps";
import { Order, PerpMarket } from "@sigla/perps/testing";

import { OrderCard } from "./OrderCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({ onOpenSheet: vi.fn() }));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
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
vi.mock("@lingui/react", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" }, t: translate }),
}));
vi.mock("../../../platform/asset-branding/identity", () => ({
  currentPerpAssetLogoIdentity: () => ({ kind: "perp" }),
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
  ...(await vi.importActual("../../../ui/primitives/grid-cell/GridCell")),
  ...(await vi.importActual("../../../ui/primitives/card-button/CardButton")),
  Coin: "Coin",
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

function renderCard(
  o: Order,
  market: PerpMarket | undefined,
  extras: {
    onEdit?: (() => void) | undefined;
    cancelPending?: boolean;
    onViewAttachedTpsl?: () => void;
  } = {},
) {
  const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
  act(() => {
    renderer.render(
      <OrderCard
        order={o}
        market={market}
        leverage={undefined}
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

// ── 方向 tag（严格照设计稿对齐 web `directionLabel`；色仍按 isBuy）────────────────────────
describe("OrderCard 方向 tag", () => {
  function directionTagText(container: TestInstance): string {
    const tags = container.queryAll((element) => element.type === "Tag");
    const first = tags[0];
    if (first === undefined) throw new Error("Missing direction tag");
    return String(first.props.children);
  }

  it("普通买单：Long", () => {
    const renderer = renderCard(order({ side: "buy", reduceOnly: false }), BTC);
    expect(directionTagText(renderer.container)).toBe("Long");
    act(() => renderer.unmount());
  });

  it("普通卖单：Short", () => {
    const renderer = renderCard(order({ side: "sell", reduceOnly: false }), BTC);
    expect(directionTagText(renderer.container)).toBe("Short");
    act(() => renderer.unmount());
  });

  it("reduceOnly 买单（平空）：Close Short", () => {
    const renderer = renderCard(order({ side: "buy", reduceOnly: true }), BTC);
    expect(directionTagText(renderer.container)).toBe("Close Short");
    act(() => renderer.unmount());
  });

  it("reduceOnly 卖单（平多）：Close Long", () => {
    const renderer = renderCard(order({ side: "sell", reduceOnly: true }), BTC);
    expect(directionTagText(renderer.container)).toBe("Close Long");
    act(() => renderer.unmount());
  });
});

// ── 随单 TP/SL 通栏（SIGLA-885）：仅挂了才出；单腿直出价格值，分批（同 kind ≥2 条）价格位退回 View ──
describe("OrderCard 随单 TP/SL", () => {
  const TP_LEG = {
    kind: "takeProfit" as const,
    execution: "market" as const,
    triggerCondition: "Price above 90000",
    triggerPrice: "90000",
    limitPrice: "82800",
    size: "0.001",
  };
  const SL_LEG = {
    kind: "stopLoss" as const,
    execution: "market" as const,
    triggerCondition: "Price below 40000",
    triggerPrice: "40000",
    limitPrice: "38000",
    size: "0.001",
  };

  afterEach(() => {
    mocks.onOpenSheet.mockReset();
  });

  function rowTexts(container: TestInstance, oid: number): ReadonlyArray<string> | undefined {
    return container
      .queryAll((element) => element.props.testID === `order-attached-tpsl-${oid}`)[0]
      ?.queryAll((element) => element.type === "Text" && typeof element.props.children === "string")
      .map((element) => String(element.props.children));
  }

  it("无 attached legs：通栏不出、不占位（照设计稿）", () => {
    const renderer = renderCard(order({ oid: 20 }), BTC);

    expect(
      renderer.container.queryAll((element) => element.props.testID === "order-attached-tpsl-20"),
    ).toHaveLength(0);
    act(() => renderer.unmount());
  });

  it("单 TP 腿：TP 出带 $ 的真实价格（涨色），SL 仍 —", () => {
    const renderer = renderCard(order({ oid: 21, attachedTpslLegs: [TP_LEG] }), BTC);

    expect(rowTexts(renderer.container, 21)).toEqual(["TP/SL", "$90,000", " / ", "—"]);
    act(() => renderer.unmount());
  });

  it("单 TP + 单 SL：两侧均出真实价格；整行点开只读详情", () => {
    const renderer = renderCard(order({ oid: 22, attachedTpslLegs: [TP_LEG, SL_LEG] }), BTC, {
      onViewAttachedTpsl: mocks.onOpenSheet,
    });

    expect(rowTexts(renderer.container, 22)).toEqual(["TP/SL", "$90,000", " / ", "$40,000"]);
    const row = renderer.container.queryAll(
      (element) => element.props.testID === "order-attached-tpsl-22",
    )[0];
    act(() => row?.props.onPress());
    expect(mocks.onOpenSheet).toHaveBeenCalledOnce();
    act(() => renderer.unmount());
  });

  it("分批（同 kind 两条 TP）：单值展示失真，价格位退回 View", () => {
    const renderer = renderCard(order({ oid: 23, attachedTpslLegs: [TP_LEG, TP_LEG] }), BTC, {
      onViewAttachedTpsl: mocks.onOpenSheet,
    });

    expect(rowTexts(renderer.container, 23)).toEqual(["TP/SL", "View"]);
    act(() => renderer.unmount());
  });

  it("无详情入口（market 未解析）：通栏照出但不可点", () => {
    const renderer = renderCard(order({ oid: 24, attachedTpslLegs: [TP_LEG] }), BTC);

    const row = renderer.container.queryAll(
      (element) => element.props.testID === "order-attached-tpsl-24",
    )[0];
    expect(row?.props.disabled).toBe(true);
    act(() => renderer.unmount());
  });

  it("行装配层把通栏入口折成随单 TP/SL 主体（点击那一刻的订单 + 市场），交给挂单区的 sheet", async () => {
    const { OrderCardRow: Row } = await import("./OrderCard");
    const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
    const parent = order({ oid: 25, attachedTpslLegs: [TP_LEG, TP_LEG] });
    act(() => {
      renderer.render(
        <Row
          order={parent}
          market={BTC}
          leverage={undefined}
          last
          cancelActionFor={
            Object.assign(() => ({ disabled: false, run: vi.fn() }), {
              pendingOid: undefined,
            }) as never
          }
          feedback={{ cancelOrder: vi.fn() } as never}
          onOpenSheet={mocks.onOpenSheet}
        />,
      );
    });

    const row = renderer.container.queryAll(
      (element) => element.props.testID === "order-attached-tpsl-25",
    );
    expect(row).toHaveLength(1);
    act(() => row[0]?.props.onPress());

    expect(mocks.onOpenSheet).toHaveBeenCalledOnce();
    expect(mocks.onOpenSheet).toHaveBeenCalledWith({
      kind: "attachedTpsl",
      order: parent,
      market: BTC,
    });
    act(() => renderer.unmount());
  });
});

// ── 头部 Edit/Cancel（严格照设计稿：替换旧「Open」静态标签与底部满宽 Cancel）──────────────────
describe("OrderCard 头部 Edit/Cancel", () => {
  it("onEdit 未定义（无格可改 / market 未解析）：不出 Edit 按钮，Cancel 仍在", () => {
    const renderer = renderCard(order({ oid: 30 }), BTC);

    expect(
      renderer.container.queryAll((element) => element.props.testID === "order-edit-30"),
    ).toHaveLength(0);
    expect(
      renderer.container.queryAll((element) => element.props.testID === "order-cancel-30"),
    ).toHaveLength(1);
    act(() => renderer.unmount());
  });

  it("onEdit 已定义：Edit 按钮出现，按下即回调", () => {
    const onEdit = vi.fn();
    const renderer = renderCard(order({ oid: 31 }), BTC, { onEdit });

    const btn = renderer.container.queryAll(
      (element) => element.props.testID === "order-edit-31",
    )[0];
    expect(btn).toBeDefined();
    act(() => btn?.props.onPress());
    expect(onEdit).toHaveBeenCalledOnce();
    act(() => renderer.unmount());
  });

  it("不再有底部满宽撤单按钮——撤单入口收拢进头部小按钮", () => {
    const renderer = renderCard(order({ oid: 32 }), BTC);
    // 头部小按钮与旧底部按钮共用 `order-cancel-${oid}` testID，只应有一个。
    expect(
      renderer.container.queryAll((element) => element.props.testID === "order-cancel-32"),
    ).toHaveLength(1);
    act(() => renderer.unmount());
  });
});

// ── 只读形态（SIGLA-989：vault 详情看的是别人的挂单）────────────────────────────────────────
describe("OrderCard 只读形态", () => {
  it("不给 onCancel / onSelectMarket：无 Cancel 按钮，市场名是纯文本不可点", () => {
    const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
    act(() => {
      renderer.render(
        <OrderCard order={order()} market={BTC} leverage={undefined} last onEdit={undefined} />,
      );
    });
    const ids = renderer.container
      .queryAll((element) => typeof element.props.testID === "string")
      .map((element) => String(element.props.testID));

    expect(ids.some((id) => id.startsWith("order-cancel-"))).toBe(false);
    expect(renderer.container.queryAll((element) => element.type === "Pressable")).toHaveLength(0);
    expect(ids).toContain("order-market-58948658568");
    act(() => renderer.unmount());
  });
});
