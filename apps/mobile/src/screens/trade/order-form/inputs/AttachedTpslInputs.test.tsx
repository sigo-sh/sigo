import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type PerpsOrderTicketFields } from "@sigla/perps";
import { PerpMarket } from "@sigla/perps/testing";

import { AttachedTpslInputs } from "./AttachedTpslInputs";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
}));

// 浮动 label 的 CSS transitions 载体（ADR-0136 决策 2）——真身在 jsdom 下 import 即炸。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("@lingui/react", () => ({
  Trans: ({ children, message }: { children?: ReactNode; message?: string }) =>
    message ?? children ?? null,
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
    i18n: {
      _: (descriptor: string | { id?: string; message?: string }) =>
        typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id ?? ""),
    },
  }),
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ mutedForeground: "#888", text3: "#666" }),
}));
vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual("../../../../ui/patterns/field/Field")),
  Checkbox: "Checkbox",
}));
vi.mock("../../PerpsOrderTicketContext", () => ({
  usePerpsOrderTicketContext: () => {
    const view = { fields: snapshot.fields, buy: snapshot.buy, sell: snapshot.sell };
    return {
      display: { getSnapshot: () => view, subscribe: () => () => undefined },
      dispatch: mocks.dispatch,
    };
  },
}));

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

type TpslDraft = PerpsOrderTicketFields["tpsl"];

const EMPTY_TPSL: TpslDraft = {
  enabled: true,
  tpTriggerPrice: "",
  slTriggerPrice: "",
  tpGain: "",
  slLoss: "",
  amountUnit: "%",
};

let tpsl: TpslDraft = EMPTY_TPSL;
let size = "1";
/** 内核发布的逐字段反馈（已经过提交尝试门控）。 */
let feedback = new Map<string, { field: string; code: string }>();

const snapshot = {
  get fields() {
    return {
      side: "buy" as const,
      size,
      tpsl,
    };
  },
  get buy() {
    return { feedback };
  },
  get sell() {
    return { feedback };
  },
  dispatch: mocks.dispatch,
};

function findByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function queryByTestId(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

function render() {
  const renderer = createRoot({ textComponentTypes: ["Text", "AnimatedText"] });
  act(() => renderer.render(<AttachedTpslInputs market={market} />));
  return renderer;
}

describe("AttachedTpslInputs", () => {
  beforeEach(() => {
    mocks.dispatch.mockReset();
    mocks.dispatch.mockReturnValue({ status: "accepted", changed: true, inputFields: [] });
    tpsl = { ...EMPTY_TPSL, enabled: false };
    size = "1";
    feedback = new Map();
  });

  // 换算、入场参考价与偏好发布都归 ticket（SIGLA-968，内核 reducer / runtime 直测覆盖）；
  // 本件只把控件事件翻成细粒度 intent。
  it("关闭态只出勾选入口；勾上发 toggleAttachedTpsl", async () => {
    const renderer = render();

    expect(queryByTestId(renderer.container, "order-tp-trigger-input")).toBeUndefined();
    expect(queryByTestId(renderer.container, "order-sl-trigger-input")).toBeUndefined();

    await act(async () => findByTestId(renderer.container, "order-attached-tpsl").props.onPress());

    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "toggleAttachedTpsl",
      enabled: true,
    });

    await act(async () => renderer.unmount());
  });

  it("开启态渲染 TP/SL 两腿四格", async () => {
    tpsl = { ...EMPTY_TPSL, enabled: true };
    const renderer = render();

    findByTestId(renderer.container, "order-tp-trigger-input");
    findByTestId(renderer.container, "order-tp-gain-input");
    findByTestId(renderer.container, "order-sl-trigger-input");
    findByTestId(renderer.container, "order-sl-loss-input");

    await act(async () => renderer.unmount());
  });

  it.each([
    ["order-tp-trigger-input", { kind: "tp", field: "price" }],
    ["order-tp-gain-input", { kind: "tp", field: "amount" }],
    ["order-sl-trigger-input", { kind: "sl", field: "price" }],
    ["order-sl-loss-input", { kind: "sl", field: "amount" }],
  ] as const)("编辑 %s 发 editTpslLeg（对端回填归 ticket）", async (testID, leg) => {
    tpsl = { ...EMPTY_TPSL, enabled: true };
    const renderer = render();

    await act(async () => findByTestId(renderer.container, testID).props.onChangeText("2200"));

    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "editTpslLeg",
      ...leg,
      value: "2200",
    });

    await act(async () => renderer.unmount());
  });

  it("Gain/Loss 框放行前导负号并换带 `-` 的键盘；非法串不外发（SIGLA-1146）", async () => {
    tpsl = { ...EMPTY_TPSL, enabled: true };
    const renderer = render();
    const gain = findByTestId(renderer.container, "order-tp-gain-input");

    expect(gain.props.keyboardType).toBe("numbers-and-punctuation");
    expect(gain.props.inputMode).toBeUndefined();

    await act(async () => gain.props.onChangeText("-5"));
    expect(mocks.dispatch).toHaveBeenLastCalledWith({
      type: "editTpslLeg",
      kind: "tp",
      field: "amount",
      value: "-5",
    });

    mocks.dispatch.mockClear();
    await act(async () => gain.props.onChangeText("12.345"));
    // % 第 3 位小数：键入期闸回退原值（空串），不是外发非法串
    expect(mocks.dispatch).toHaveBeenLastCalledWith({
      type: "editTpslLeg",
      kind: "tp",
      field: "amount",
      value: "",
    });

    await act(async () => renderer.unmount());
  });

  it("切换 %/$ 单位发 setTpslUnit", async () => {
    tpsl = { ...EMPTY_TPSL, enabled: true, tpTriggerPrice: "2200", tpGain: "100.00" };
    const renderer = render();

    await act(async () => findByTestId(renderer.container, "order-tp-gain-unit").props.onPress());

    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith({ type: "setTpslUnit", unit: "$" });

    await act(async () => renderer.unmount());
  });

  it("«$» 单位且未填数量：金额格禁用，触发价格仍可编辑", async () => {
    tpsl = { ...EMPTY_TPSL, enabled: true, amountUnit: "$" };
    size = "0";
    const renderer = render();

    expect(findByTestId(renderer.container, "order-tp-gain-input").props.editable).toBe(false);
    expect(findByTestId(renderer.container, "order-sl-loss-input").props.editable).toBe(false);
    expect(findByTestId(renderer.container, "order-tp-trigger-input").props.editable).not.toBe(
      false,
    );

    await act(async () => renderer.unmount());
  });

  // 「刚勾上两腿全空不报红」的门控归内核（提交尝试前不发反馈），壳只跟着字段反馈走。
  it.each([
    ["无字段反馈", false],
    ["有 attachedTpsl 字段反馈", true],
  ] as const)("腿级报红只跟随字段反馈：%s", async (_name, expectRed) => {
    tpsl = { ...EMPTY_TPSL, enabled: true };
    if (expectRed) {
      feedback = new Map([
        ["attachedTpsl", { field: "attachedTpsl", code: "missingAttachedTpsl" }],
      ]);
    }
    const renderer = render();

    // 报红落在 OrderNumField 外框的 `border-short` 上（两条腿各一个）。
    const red = renderer.container.queryAll((element) =>
      String(element.props.className ?? "").includes("border-short"),
    );
    expect(red).toHaveLength(expectRed ? 2 : 0);

    await act(async () => renderer.unmount());
  });

  // SIGLA-1147：腿级反馈只红出错的那条腿的触发价，另一条不红。
  it.each([
    ["attachedTp", "order-tp-trigger-input", "order-sl-trigger-input"],
    ["attachedSl", "order-sl-trigger-input", "order-tp-trigger-input"],
  ] as const)("腿级反馈 %s 只红对应触发价", async (field, redId, cleanId) => {
    tpsl = { ...EMPTY_TPSL, enabled: true, tpTriggerPrice: "110", slTriggerPrice: "105" };
    feedback = new Map([[field, { field, code: "invalidAttachedTp" }]]);
    const renderer = render();

    // 红边在输入外框上：找带 border-short 的外框里是否含该 testID 的输入。
    const isRed = (testID: string) =>
      renderer.container
        .queryAll((element) => String(element.props.className ?? "").includes("border-short"))
        .some((frame) => frame.queryAll((element) => element.props.testID === testID).length > 0);
    expect(isRed(redId)).toBe(true);
    expect(isRed(cleanId)).toBe(false);

    await act(async () => renderer.unmount());
  });

  it("两腿反馈同在 → 两个触发价都红", async () => {
    tpsl = { ...EMPTY_TPSL, enabled: true, tpTriggerPrice: "90", slTriggerPrice: "105" };
    feedback = new Map([
      ["attachedTp", { field: "attachedTp", code: "invalidAttachedTp" }],
      ["attachedSl", { field: "attachedSl", code: "invalidAttachedSl" }],
    ]);
    const renderer = render();

    const red = renderer.container.queryAll((element) =>
      String(element.props.className ?? "").includes("border-short"),
    );
    expect(red).toHaveLength(2);

    await act(async () => renderer.unmount());
  });
});
