// 挂单卡头部 Edit 入口的行装配证据：凡有一格可改，按 Edit 直接开同屏改价改量的 Edit Order 面
// （照设计稿 screen-positions.jsx OrderCard；面内只渲染可改的格，由面自己按同一矩阵判）。
// 与 `orderModifyFields.test.ts` 分工：那份钉「矩阵本身与内核计划器同口径」，本份钉「矩阵怎样
// 决定 Edit 按钮出不出、开哪个面」。
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type OrderFields } from "@sigla/perps";
import { Order, PerpMarket } from "@sigla/perps/testing";

import { OrderCardRow } from "../OrderCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// 切市场写入口是真 `selectPerpMarket`（进程级 store），本文件不点它。
const mocks = vi.hoisted(() => ({ onOpenSheet: vi.fn() }));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
function translate(descriptor: { message?: string; id?: string } | string): string {
  if (typeof descriptor === "string") return descriptor;
  return descriptor.message ?? descriptor.id ?? "";
}
vi.mock("@lingui/react", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" }, t: translate }),
}));
vi.mock("../../../../platform/asset-branding/identity", () => ({
  currentPerpAssetLogoIdentity: () => ({ kind: "perp" }),
}));
vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual("../../../../ui/primitives/grid-cell/GridCell")),
  ...(await vi.importActual("../../../../ui/primitives/card-button/CardButton")),
  Coin: "Coin",
  Icon: "Ionicons",
  Tag: "Tag",
  SheetHeader: "SheetHeader",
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

function renderRow(o: Order, market: PerpMarket | undefined, allowEdit?: boolean) {
  const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
  act(() => {
    renderer.render(
      <OrderCardRow
        order={o}
        market={market}
        leverage={undefined}
        last
        cancelActionFor={
          (() => undefined) as unknown as ComponentProps<typeof OrderCardRow>["cancelActionFor"]
        }
        feedback={
          { cancelOrder: vi.fn() } as unknown as ComponentProps<typeof OrderCardRow>["feedback"]
        }
        {...(allowEdit === undefined ? {} : { allowEdit })}
        onOpenSheet={mocks.onOpenSheet}
      />,
    );
  });
  return renderer;
}

function editButton(renderer: ReturnType<typeof renderRow>, oid: number) {
  return renderer.container.queryAll((element) => element.props.testID === `order-edit-${oid}`)[0];
}

afterEach(() => {
  mocks.onOpenSheet.mockClear();
});

describe("OrderCardRow Edit 入口（有格可改：直接开 Edit Order 面）", () => {
  it("普通 Limit（两格可改）：按 Edit 一步交出改单主体（按 oid），不再过渡选字段", () => {
    const o = order({ oid: 4242, coin: "ETH" });
    const renderer = renderRow(o, BTC);

    act(() => editButton(renderer, 4242)?.props.onPress());

    expect(mocks.onOpenSheet).toHaveBeenCalledTimes(1);
    expect(mocks.onOpenSheet).toHaveBeenCalledWith({ kind: "modify", oid: 4242 });
    act(() => renderer.unmount());
  });

  it("Stop Market（只 size 可改）：同样一步开 Edit Order 面", () => {
    const o = order({
      oid: 4244,
      orderType: "Stop Market",
      triggerCondition: "Price above 90000",
      triggerPrice: "90000",
      limitPrice: "92000",
      tif: null,
    });
    const renderer = renderRow(o, BTC);

    act(() => editButton(renderer, 4244)?.props.onPress());

    expect(mocks.onOpenSheet).toHaveBeenCalledTimes(1);
    expect(mocks.onOpenSheet).toHaveBeenCalledWith({ kind: "modify", oid: 4244 });
    act(() => renderer.unmount());
  });
});

describe("OrderCardRow Edit 入口（无格可改：不出按钮）", () => {
  it("整仓 TP/SL 的 Stop Market（sz=0 哨兵 + 保护价）：两格皆不可改，Edit 不出现", () => {
    const o = order({
      oid: 4245,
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
    const renderer = renderRow(o, BTC);

    expect(editButton(renderer, 4245)).toBeUndefined();
    expect(mocks.onOpenSheet).not.toHaveBeenCalled();
    act(() => renderer.unmount());
  });

  it("market 未解析：不折 onEdit，Edit 不出现", () => {
    const renderer = renderRow(order({ oid: 4246, coin: "WIF" }), undefined);

    expect(editButton(renderer, 4246)).toBeUndefined();
    expect(mocks.onOpenSheet).not.toHaveBeenCalled();
    act(() => renderer.unmount());
  });
});

describe("OrderCardRow allowEdit={false}（SIGLA-829：History 屏复用挂单卡不出 Edit）", () => {
  it("普通 Limit（两格皆可改）：allowEdit=false 时 Edit 仍不出现，按下也不开任何 sheet", () => {
    const o = order({ oid: 4247, coin: "ETH" });
    const renderer = renderRow(o, BTC, false);

    expect(editButton(renderer, 4247)).toBeUndefined();
    expect(mocks.onOpenSheet).not.toHaveBeenCalled();
    act(() => renderer.unmount());
  });

  it("省略 allowEdit（Trade 屏既有用法）：默认仍是 true，Edit 照常出现", () => {
    const o = order({ oid: 4248, coin: "ETH" });
    const renderer = renderRow(o, BTC);

    expect(editButton(renderer, 4248)).toBeDefined();
    act(() => renderer.unmount());
  });
});
