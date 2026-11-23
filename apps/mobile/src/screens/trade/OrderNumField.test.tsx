// 价格小框失焦 snap 的**方向**用例（SIGLA-746 / ADR-0134 决策 1）+ 输入期闸用例（SIGLA-807 /
// ADR-0140 决策 1/3）。
//
// 回填值会被原样提交回去 ⇒ 必须走「协议量化」门（`roundToValidTick(value, side)`），
// 而不是任何展示门：同一个半位输入，买单向下、卖单向上，两侧结果不同才算这道门真接上了。
import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";

import { OrderNumField } from "./OrderNumField";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/patterns/field/Field")),
}));
// 浮动 label 的 CSS transitions 载体（ADR-0136 决策 2）——真身在 jsdom 下 import 即炸。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#6b7280" }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));

// ETH szDecimals=4 ⇒ maxDp = 6-4 = 2；`2450.15` 恰落在 5 sig figs 的半位上。
const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

/** 渲染给定的字段、触发一次失焦，返回它回填了什么（没回填则 undefined）。 */
function blur(field: (onChange: (next: string) => void) => ReactElement): string | undefined {
  const onChange = vi.fn();
  const renderer = createRoot({ textComponentTypes: ["Text", "AnimatedText"] });
  act(() => renderer.render(field(onChange)));
  const input = renderer.container.queryAll(
    (candidate: TestInstance) => candidate.props.testID === "field",
  )[0];
  if (input === undefined) throw new Error("Missing input");
  act(() => (input.props as { onBlur: () => void }).onBlur());
  act(() => renderer.unmount());
  return onChange.mock.calls[0]?.[0] as string | undefined;
}

function blurPrice(value: string, side: "buy" | "sell"): string | undefined {
  return blur((onChange) => (
    <OrderNumField
      testID="field"
      label="Price"
      value={value}
      onChange={onChange}
      kind="price"
      market={market}
      side={side}
    />
  ));
}

describe("OrderNumField 失焦 snap 方向", () => {
  it("同一半位输入按 side 分道：买单向下取、卖单向上取", () => {
    expect(blurPrice("2450.15", "buy")).toBe("2450.1");
    expect(blurPrice("2450.15", "sell")).toBe("2450.2");
  });

  it("回填值逐位等于提交侧那道门的输出", () => {
    for (const side of ["buy", "sell"] as const) {
      expect(blurPrice("2450.15", side)).toBe(market.roundToValidTick("2450.15", side));
    }
  });

  // 方向不是可选参数：`kind="price"` 不给 `side` 是**编译错误**（ADR-0134 决策 2），
  // 故这里只守「非价格档不 snap」——「缺方向静默不 snap」那条路在类型上已不存在。
  it("非价格档不 snap（数量 / 时长没有 tick 可对齐）", () => {
    expect(
      blur((onChange) => (
        <OrderNumField
          testID="field"
          label="Skew"
          value="2450.15"
          onChange={onChange}
          kind="decimal"
        />
      )),
    ).toBeUndefined();
  });
});

/** 渲染给定字段、触发一次 onChangeText，返回它调了几次 onChange 以及最后一次传了什么。 */
function type(
  field: (onChange: (next: string) => void) => ReactElement,
  text: string,
): { calls: number; last: string | undefined; liveMessage: string } {
  const onChange = vi.fn();
  const renderer = createRoot({ textComponentTypes: ["Text", "AnimatedText"] });
  act(() => renderer.render(field(onChange)));
  const input = renderer.container.queryAll(
    (candidate: TestInstance) => candidate.props.testID === "field",
  )[0];
  if (input === undefined) throw new Error("Missing input");
  act(() => (input.props as { onChangeText: (t: string) => void }).onChangeText(text));
  const liveRegion = renderer.container.queryAll(
    (candidate: TestInstance) => candidate.props.accessibilityLiveRegion === "polite",
  )[0];
  const liveMessage = (liveRegion?.children as ReadonlyArray<unknown> | undefined)
    ?.map((child) => String(child))
    .join("");
  act(() => renderer.unmount());
  return {
    calls: onChange.mock.calls.length,
    last: onChange.mock.calls.at(-1)?.[0] as string | undefined,
    liveMessage: liveMessage ?? "",
  };
}

describe("OrderNumField 输入期闸（SIGLA-807）", () => {
  it("price 档：非法 tick 当场打不进，值维持原样并播报一次", () => {
    // ETH szDecimals=4 ⇒ maxDp=2；`245.123` 第三位小数越界。
    const result = type(
      (onChange) => (
        <OrderNumField
          testID="field"
          label="Price"
          value="245.12"
          onChange={onChange}
          kind="price"
          market={market}
          side="buy"
        />
      ),
      "245.123",
    );
    expect(result.last).toBe("245.12");
    expect(result.liveMessage).not.toBe("");
  });

  it("price 档：合法 tick 正常打进，不播报", () => {
    const result = type(
      (onChange) => (
        <OrderNumField
          testID="field"
          label="Price"
          value="245.1"
          onChange={onChange}
          kind="price"
          market={market}
          side="buy"
        />
      ),
      "245.12",
    );
    expect(result.last).toBe("245.12");
    expect(result.liveMessage).toBe("");
  });

  it("price 档：空值与单独小数点是可继续编辑的中间态", () => {
    expect(
      type(
        (onChange) => (
          <OrderNumField
            testID="field"
            label="Price"
            value="245"
            onChange={onChange}
            kind="price"
            market={market}
            side="buy"
          />
        ),
        "245.",
      ).last,
    ).toBe("245.");
  });

  it("decimal 档：未传 decimals 不罩精度轴（Gain/Loss、Size Skew 这类无协议锚点的字段）", () => {
    const result = type(
      (onChange) => (
        <OrderNumField
          testID="field"
          label="Skew"
          value="1.2345"
          onChange={onChange}
          kind="decimal"
        />
      ),
      "1.23456",
    );
    expect(result.last).toBe("1.23456");
    expect(result.liveMessage).toBe("");
  });

  it("decimal 档：传了 decimals 时罩住，超位当场打不进", () => {
    const result = type(
      (onChange) => (
        <OrderNumField
          testID="field"
          label="Skew"
          value="1.23"
          onChange={onChange}
          kind="decimal"
          decimals={2}
        />
      ),
      "1.234",
    );
    expect(result.last).toBe("1.23");
    expect(result.liveMessage).not.toBe("");
  });

  it("integer 档：字符级清洗本身即闸，非数字打不进", () => {
    const result = type(
      (onChange) => (
        <OrderNumField testID="field" label="Orders" value="1" onChange={onChange} kind="integer" />
      ),
      "1a",
    );
    expect(result.last).toBe("1");
  });
});

describe("OrderNumField 多字符插入整块闸（SIGLA-1116，与 web SIGLA-1096 同源）", () => {
  const field = (kind: "price" | "decimal" | "integer", value = "") =>
    function renderField(onChange: (next: string) => void) {
      return kind === "price" ? (
        <OrderNumField
          testID="field"
          label="Price"
          value={value}
          onChange={onChange}
          kind="price"
          market={market}
          side="buy"
        />
      ) : kind === "decimal" ? (
        <OrderNumField
          testID="field"
          label="Skew"
          value={value}
          onChange={onChange}
          kind="decimal"
        />
      ) : (
        <OrderNumField
          testID="field"
          label="Orders"
          value={value}
          onChange={onChange}
          kind="integer"
        />
      );
    };

  it.each(["price", "decimal", "integer"] as const)(
    "%s 档：粘贴夹杂字母整块拒收，值保持原样并播报一次",
    (kind) => {
      for (const pasted of ["0.5abc", "12abc", "  5"]) {
        const result = type(field(kind), pasted);
        expect(result.last).toBe("");
        expect(result.liveMessage).not.toBe("");
      }
    },
  );

  it.each(["price", "decimal"] as const)("%s 档：粘贴 1,000 得 1000", (kind) => {
    const result = type(field(kind), "1,000");
    expect(result.last).toBe("1000");
    expect(result.liveMessage).toBe("");
  });

  it("integer 档：粘贴 1,000 得 1000；粘贴带小数点的块整块拒收", () => {
    expect(type(field("integer"), "1,000").last).toBe("1000");
    expect(type(field("integer"), "1.5").last).toBe("");
  });

  it("逐键行为与现状一致：1 → e → 3 得 13（单字符非法键被吃掉，不算块拒收）", () => {
    let value = "";
    for (const key of ["1", "e", "3"]) {
      value = type(field("decimal", value), `${value}${key}`).last ?? value;
    }
    expect(value).toBe("13");
  });

  it("中间插入块同样判：已有 12 在中间粘贴 a1 整块拒收", () => {
    expect(type(field("decimal", "12"), "1a12").last).toBe("12");
  });
});

// 原语不自带 flex：`flex: 1` 即 `flexBasis: 0`，挂进纵向容器分到的是高度，框被压成 0 高、
// 44 高外框溢出被下一个兄弟盖住（切到条件单时触发价框被数量框叠住）。flex 分配只能由调用方透传。
describe("OrderNumField 容器 flex 归调用方", () => {
  /** 渲染后取最外层宿主节点（原语的根）的 className。 */
  function rootClassName(element: ReactElement): string {
    const renderer = createRoot({ textComponentTypes: ["Text", "AnimatedText"] });
    act(() => renderer.render(element));
    const root = renderer.container.children[0] as TestInstance | undefined;
    if (root === undefined) throw new Error("Missing root");
    const className = String((root.props as { className?: string }).className ?? "");
    act(() => renderer.unmount());
    return className;
  }

  it("不传 className 时根节点不带 flex-1（纵排按内容撑高）", () => {
    const className = rootClassName(
      <OrderNumField testID="field" label="Trigger" value="" onChange={vi.fn()} kind="integer" />,
    );
    expect(className).toContain("flex-row");
    expect(className.split(" ")).not.toContain("flex-1");
  });

  it("横排调用方传 flex-1 才分宽度", () => {
    const className = rootClassName(
      <OrderNumField
        className="flex-1"
        testID="field"
        label="Start"
        value=""
        onChange={vi.fn()}
        kind="integer"
      />,
    );
    expect(className.split(" ")).toContain("flex-1");
  });
});
