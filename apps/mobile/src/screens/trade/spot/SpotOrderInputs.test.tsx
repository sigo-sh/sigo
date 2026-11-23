// 现货下单输入段的形态用例（SIGLA-594 / ADR-0117）——价格位按类型分档、`Best` 同侧改绑、单位键两档。
import { act, createElement, type ReactNode } from "react";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SpotOrderTypeTab } from "@sigla/spot";
import { SpotMarket } from "@sigla/spot/testing";

import { SizeFieldDisplayProvider } from "../sizeFieldDisplay";
import { SpotOrderInputs } from "./SpotOrderInputs";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  orderType: "limit" as SpotOrderTypeTab,
  orderBasis: "size" as "size" | "value",
  side: "buy" as "buy" | "sell",
  // 串型存放：`vi.hoisted` 早于 import 求值，拿不到 BigNumber 构造器。
  bbo: { bid: "2400.5", ask: "2401.5" } as
    { bid: string | undefined; ask: string | undefined } | undefined,
  price: "2300",
  sizePresetDisabled: false,
  dispatch: vi.fn(),
  presentUnitSheet: vi.fn(),
}));

// 浮动 label 的 CSS transitions 载体（ADR-0136 决策 2）——真身在 jsdom 下 import 即炸。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
function linguiMock() {
  const translate = (message: string | { message?: string; id?: string }) =>
    typeof message === "string" ? message : (message.message ?? message.id ?? "");
  return {
    // `<Plural>` 被 macro 展开成 `<Trans {...descriptor}/>`，复数值落在 `values` 里。替身把它原样印
    // 出来，精度提示的**位数**才断言得到（真 catalog 不进单测，断言译文没有意义）。
    Trans: ({
      children,
      values,
    }: {
      readonly children?: ReactNode;
      readonly values?: { readonly decimals?: number };
    }) => (values?.decimals === undefined ? (children ?? null) : String(values.decimals)),
    useLingui: () => ({ _: translate, i18n: { _: translate }, t: translate }),
  };
}
vi.mock("@lingui/react", linguiMock);
vi.mock("@lingui/react/macro", linguiMock);
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ mutedForeground: "gray", text3: "gray" }),
}));
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  ...(await vi.importActual("../../../ui/foundation/radius")),
  ...(await vi.importActual("../../../ui/patterns/field/Field")),
  PercentSlider: (props: Record<string, unknown>) => createElement("PercentSlider", props),
  Sheet: () => null,
  useSheet: () => ({
    present: mocks.presentUnitSheet,
    confirm: () => undefined,
    cancel: () => undefined,
  }),
  // 断言只读 testID / onPress / disabled。Best 不走 Button，但仍是一颗 Pressable。
  Button: ({
    children,
    onPress,
    testID,
    disabled,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    testID?: string;
    disabled?: boolean;
  }) =>
    createElement(
      "Pressable",
      { onPress, testID, disabled },
      createElement("Text", null, children),
    ),
}));
// 单位 sheet 的生命周期由底座测试管；这里只钉「单位键 → 呈现本输入自持的单位 sheet」接线。
vi.mock("./SpotOrderUnitSheet", () => ({ SpotOrderUnitSheet: () => null }));
vi.mock("../spotOrderTicketContext", () => ({
  useSpotOrderTicketContext: () => ({
    dispatch: mocks.dispatch,
    display: { getSnapshot: () => snapshot(), subscribe: () => () => undefined },
  }),
  useSpotOrderTicketInteractionIdentity: () => "identity",
}));

// 真 `useSpotOrderTicketSelection` 走 useSyncExternalStore：同一份票据态必须交回同一快照身份
// （真票据 runtime 亦然），否则 selector 产出的新对象会被当成「快照恒在变」而无限重渲。
let cachedSnapshot:
  { readonly key: string; readonly value: ReturnType<typeof buildSnapshot> } | undefined;
function snapshot() {
  const value = buildSnapshot();
  const key = JSON.stringify(value);
  if (cachedSnapshot?.key !== key) cachedSnapshot = { key, value };
  return cachedSnapshot.value;
}

function buildSnapshot() {
  return {
    fields: {
      price: mocks.price,
      mid: "2400",
      orderType: mocks.orderType,
      side: mocks.side,
      bbo:
        mocks.bbo === undefined
          ? undefined
          : {
              bid: mocks.bbo.bid === undefined ? undefined : new BigNumber(mocks.bbo.bid),
              ask: mocks.bbo.ask === undefined ? undefined : new BigNumber(mocks.bbo.ask),
            },
      sizeInput: "1.5",
      valueInput: "3450",
      sizeRatio: 25,
      orderBasis: mocks.orderBasis,
      sizePresetDisabled: mocks.sizePresetDisabled,
    },
  };
}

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

function render(target: SpotMarket = market) {
  const renderer = createRoot({ textComponentTypes: ["Text", "AnimatedText"] });
  // 显示口径走真身（区块根共享件，SIGLA-818/819）；本文件不验百分比态，读口照草稿替身绑。
  const source = {
    subscribe: () => () => undefined,
    readAmountValue: () => {
      const { orderBasis, sizeInput, valueInput } = snapshot().fields;
      return orderBasis === "size" ? sizeInput : valueInput;
    },
    readPercent: () => snapshot().fields.sizeRatio,
  };
  act(() =>
    renderer.render(
      <SizeFieldDisplayProvider identity="identity" source={source}>
        <SpotOrderInputs market={target} />
      </SizeFieldDisplayProvider>,
    ),
  );
  return renderer;
}

function find(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

function textContent(node: TestInstance): string {
  return node.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}

function require_(container: TestInstance, testID: string): TestInstance {
  const match = find(container, testID);
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

describe("SpotOrderInputs", () => {
  beforeEach(() => {
    mocks.orderType = "limit";
    mocks.orderBasis = "size";
    mocks.side = "buy";
    mocks.bbo = { bid: "2400.5", ask: "2401.5" };
    mocks.price = "2300";
    mocks.sizePresetDisabled = false;
    mocks.dispatch.mockReset();
    mocks.presentUnitSheet.mockReset();
  });

  it.each([
    ["buy", "2400.5"],
    ["sell", "2401.5"],
  ] as const)("Best 取同侧最优价：%s → %s", (side, expected) => {
    mocks.side = side;
    const renderer = render();

    act(() => require_(renderer.container, "spot-best-price").props.onPress());

    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "enterPrice",
      value: market.roundToValidTick(expected, side),
    });
    act(() => renderer.unmount());
  });

  it("BBO 未就绪时 Best 置灰，不臆造价格", () => {
    mocks.bbo = undefined;
    const renderer = render();

    const best = require_(renderer.container, "spot-best-price");
    expect(best.props.disabled).toBe(true);
    act(() => best.props.onPress());
    expect(mocks.dispatch).not.toHaveBeenCalled();

    act(() => renderer.unmount());
  });

  it("余额非 fresh 时拖 / 点滑块不改值：onChange 驳回、不发意图；fresh 时照常派发", () => {
    mocks.sizePresetDisabled = true;
    const renderer = render();
    const slider = () => renderer.container.queryAll((node) => node.type === "PercentSlider")[0]!;

    let accepted: unknown;
    act(() => {
      accepted = slider().props.onChange(50);
    });
    expect(accepted).toBe(false);
    expect(mocks.dispatch).not.toHaveBeenCalled();
    act(() => renderer.unmount());

    mocks.sizePresetDisabled = false;
    mocks.dispatch.mockReturnValue({ status: "accepted", changed: true });
    const fresh = render();
    act(() => {
      accepted = fresh.container
        .queryAll((node) => node.type === "PercentSlider")[0]!
        .props.onChange(50);
    });
    expect(accepted).toBe(true);
    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({ type: "applySizeRatio", ratio: 50 });
    act(() => fresh.unmount());
  });

  it("市价档不出价格输入框", () => {
    mocks.orderType = "market";
    const renderer = render();

    expect(find(renderer.container, "spot-price-input")).toBeUndefined();
    expect(find(renderer.container, "spot-best-price")).toBeUndefined();
    expect(find(renderer.container, "spot-size-input")).toBeDefined();

    act(() => renderer.unmount());
  });

  it.each(["scale", "twap", "chase"] as const)("%s 档不出通用价格位（各有专属字段）", (type) => {
    mocks.orderType = type;
    const renderer = render();

    expect(find(renderer.container, "spot-price-input")).toBeUndefined();
    // 数量位与滑杆恒在。
    expect(find(renderer.container, "spot-size-input")).toBeDefined();

    act(() => renderer.unmount());
  });

  it.each([
    ["size", "HYPE", "1.5"],
    ["value", "USDC", "3450"],
  ] as const)("单位键印当前档 %s → %s，并回显该档的输入值", (basis, label, value) => {
    mocks.orderBasis = basis;
    const renderer = render();

    const trigger = require_(renderer.container, "spot-order-size-unit-trigger");
    expect(textContent(trigger)).toContain(label);
    expect(require_(renderer.container, "spot-size-input").props.value).toBe(value);

    act(() => trigger.props.onPress());
    expect(mocks.presentUnitSheet).toHaveBeenCalledOnce();

    act(() => renderer.unmount());
  });

  // SIGLA-765 / ADR-0136 决策 5：± 步进下岗，它腾出的框内量化入口由**失焦规整**补上。
  // 本用例是原先那条「± 走 market tick」的原地改写——同一个断言目标（框内看得到合法价），
  // 换了入口。`2300.126` 超 5 sig figs，买单向下取、卖单向上取，两侧不同才算方向真接上了。
  it.each([
    ["buy", "2300.1"],
    ["sell", "2300.2"],
  ] as const)("失焦把手打的非法价规整到合法 tick：%s → %s", (side, expected) => {
    mocks.side = side;
    mocks.price = "2300.126";
    const renderer = render();

    act(() => require_(renderer.container, "spot-price-input").props.onBlur());

    // 逐位等于提交侧那道门的输出（`SpotOrderAssessment` 调的是同一个 `roundToValidTick`）：
    // 用户看到的和签掉的必须是同一个数（ADR-0134 决策 1）。
    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "enterPrice",
      value: market.roundToValidTick("2300.126", side),
    });
    expect(market.roundToValidTick("2300.126", side)).toBe(expected);
    act(() => renderer.unmount());
  });

  it("价格为空 / 非正数时失焦不回填（没有可规整的价，别造一个出来）", () => {
    mocks.price = "";
    const renderer = render();

    act(() => require_(renderer.container, "spot-price-input").props.onBlur());

    expect(mocks.dispatch).not.toHaveBeenCalled();
    act(() => renderer.unmount());
  });

  it("± 两颗步进键已不存在（照稿，新稿零步进控件）", () => {
    const renderer = render();

    expect(find(renderer.container, "spot-price-input-increment")).toBeUndefined();
    expect(find(renderer.container, "spot-price-input-decrement")).toBeUndefined();

    act(() => renderer.unmount());
  });
});
