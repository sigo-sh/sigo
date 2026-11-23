// 盒式输入框 `Field` 的外框 / 浮动 label / 槽位 / 度量档用例。sheet 内外同一件，输入本体固定是 `Input`，
// 由「绑的是 Input」一条钉住；Input 按宿主切换本体（ADR-0176）由 Input.test.tsx 钉，这里宿主恒为 sheet 外。
import { act, type ReactElement } from "react";
import { Text } from "react-native";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { motionDurations } from "../../foundation/motionTokens";
import { Field } from "./Field";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#6b7280", mutedForeground: "#9ca3af" }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));

function render(node: ReactElement) {
  const renderer = createRoot({ textComponentTypes: ["Text", "AnimatedText"] });
  act(() => renderer.render(node));
  return renderer;
}

/** 外框 = 渲染出来的最外层 View，度量全压在它的 style 上。 */
function getBox(container: TestInstance): TestInstance {
  const matches = container.queryAll((element) => element.type === "View");
  const match = matches[0];
  if (match === undefined) throw new Error("Missing box View");
  return match;
}

function getInput(container: TestInstance): TestInstance {
  const matches = container.queryAll((element) => element.type === "TextInput");
  const match = matches[0];
  if (match === undefined) throw new Error("Missing input");
  return match;
}

/** 浮动 label = 唯一那个 Animated.Text。 */
function getLabel(container: TestInstance): TestInstance {
  const matches = container.queryAll((element) => element.type === "AnimatedText");
  const match = matches[0];
  if (match === undefined) throw new Error("Missing floating label");
  return match;
}

/** label 的两个变换量（`transform` 恒是同形数组，插值才连得上）。 */
function labelTransform(container: TestInstance): { translateY: number; scale: number } {
  const transform = getLabel(container).props.style.transform as [
    { translateY: number },
    { scale: number },
  ];
  return { translateY: transform[0].translateY, scale: transform[1].scale };
}

describe("Field", () => {
  // 三档度量照设计稿钦定，不是可调弹性；改动会同时改掉全部 sheet 内外的盒子。
  describe("度量三档枚举（不开放数值 props）", () => {
    it("md（默认）：高 52 · 圆角 RAD.card=14 · 左右内距 14", async () => {
      const renderer = render(<Field label="Amount" value="1" onChangeText={vi.fn()} />);

      const box = getBox(renderer.container).props.style;
      expect(box.height).toBe(52);
      expect(box.borderRadius).toBe(14);
      expect(box.paddingHorizontal).toBe(14);
      expect(getInput(renderer.container).props.style.fontSize).toBe(16);
      await act(async () => renderer.unmount());
    });

    it("sm：高 46 · 圆角 RAD.xl=12 · 内距 13 · 值 14", async () => {
      const renderer = render(<Field label="Amount" value="1" onChangeText={vi.fn()} size="sm" />);

      const box = getBox(renderer.container).props.style;
      expect(box.height).toBe(46);
      expect(box.borderRadius).toBe(12);
      expect(box.paddingHorizontal).toBe(13);
      expect(getInput(renderer.container).props.style.fontSize).toBe(14);
      await act(async () => renderer.unmount());
    });

    it("ticket：高 48 · 圆角 RAD.xl=12 · 值 16", async () => {
      const renderer = render(
        <Field label="Price" value="1" onChangeText={vi.fn()} size="ticket" />,
      );

      const box = getBox(renderer.container).props.style;
      expect(box.height).toBe(48);
      expect(box.borderRadius).toBe(12);
      expect(getInput(renderer.container).props.style.fontSize).toBe(16);
      await act(async () => renderer.unmount());
    });

    it("auth：高 56 · 圆角 RAD.card=14 · 内距 18 · 值 16（登录 / onboarding 大框）", async () => {
      const renderer = render(
        <Field label="Enter your email" value="a" onChangeText={vi.fn()} size="auth" />,
      );

      const box = getBox(renderer.container).props.style;
      expect(box.height).toBe(56);
      expect(box.borderRadius).toBe(14);
      expect(box.paddingHorizontal).toBe(18);
      expect(getInput(renderer.container).props.style.fontSize).toBe(16);
      // 该档 rest 16 / 上浮 label caption 11
      expect(labelTransform(renderer.container).scale).toBeCloseTo(11 / 16, 5);
      await act(async () => renderer.unmount());
    });
  });

  describe("浮动 label 两态", () => {
    it("空且未聚焦：label 居中充当占位（零位移、不缩放）", async () => {
      const renderer = render(<Field label="Close size" value="" onChangeText={vi.fn()} />);

      expect(getLabel(renderer.container).props.children).toBe("Close size");
      expect(labelTransform(renderer.container)).toEqual({ translateY: 0, scale: 1 });
      await act(async () => renderer.unmount());
    });

    it("有值：label 上移并缩小，失焦也不回落（否则会盖住已填内容）", async () => {
      const renderer = render(<Field label="Close size" value="1" onChangeText={vi.fn()} />);

      const { translateY, scale } = labelTransform(renderer.container);
      expect(translateY).toBeLessThan(0);
      // md 档缩放比 = labelSize 11 / restSize 14
      expect(scale).toBeCloseTo(11 / 14, 5);
      await act(async () => renderer.unmount());
    });

    it("空值聚焦即上移，失焦回落", async () => {
      const renderer = render(<Field label="Amount" value="" onChangeText={vi.fn()} />);

      await act(async () => getInput(renderer.container).props.onFocus());
      expect(labelTransform(renderer.container).translateY).toBeLessThan(0);

      await act(async () => getInput(renderer.container).props.onBlur());
      expect(labelTransform(renderer.container)).toEqual({ translateY: 0, scale: 1 });
      await act(async () => renderer.unmount());
    });

    it("过渡走 CSS transitions 的 transform，时长/缓动取 token，且不改 fontSize", async () => {
      const empty = render(<Field label="Amount" value="" onChangeText={vi.fn()} />);
      const emptyStyle = getLabel(empty.container).props.style;
      await act(async () => empty.unmount());

      const filled = render(<Field label="Amount" value="1" onChangeText={vi.fn()} />);
      const filledStyle = getLabel(filled.container).props.style;
      await act(async () => filled.unmount());

      expect(emptyStyle.transitionProperty).toBe("transform");
      expect(emptyStyle.transitionDuration).toBe(motionDurations.fieldLabel);
      expect(emptyStyle.transitionTimingFunction).toBeDefined();
      // 🔴 改字号会触发文本重排（安卓抖），两态的 fontSize 必须逐字相同
      expect(filledStyle.fontSize).toBe(emptyStyle.fontSize);
    });

    it("聚焦 / 失焦回调仍透传给调用方（失焦落库这类挂钩不能被内部 state 吃掉）", async () => {
      const onFocus = vi.fn();
      const onBlur = vi.fn();
      const renderer = render(
        <Field
          label="Max slippage"
          value=""
          onChangeText={vi.fn()}
          onFocus={onFocus}
          onBlur={onBlur}
        />,
      );

      await act(async () => getInput(renderer.container).props.onFocus());
      await act(async () => getInput(renderer.container).props.onBlur());
      expect(onFocus).toHaveBeenCalledTimes(1);
      expect(onBlur).toHaveBeenCalledTimes(1);
      await act(async () => renderer.unmount());
    });
  });

  describe("无障碍名", () => {
    it("默认派生自 label —— 消费点不必把同一句文案写两遍", async () => {
      const renderer = render(<Field label="Close size" value="" onChangeText={vi.fn()} />);

      expect(getInput(renderer.container).props.accessibilityLabel).toBe("Close size");
      await act(async () => renderer.unmount());
    });

    it("可读名 ≠ 可见名时才显式传（如非限价挡位下 label 印的是订单类型）", async () => {
      const renderer = render(
        <Field label="Market" accessibilityLabel="Price" value="" onChangeText={vi.fn()} />,
      );

      expect(getInput(renderer.container).props.accessibilityLabel).toBe("Price");
      await act(async () => renderer.unmount());
    });
  });

  it("容器 className 透传到外框（flex 分配 / 外边距）", async () => {
    const renderer = render(
      <Field label="Amount" value="" onChangeText={vi.fn()} className="flex-1" />,
    );

    expect(String(getBox(renderer.container).props.className)).toContain("flex-1");
    await act(async () => renderer.unmount());
  });

  it("带左附件时 gap 恒在：清除键出现只该收窄输入宽度，不该让整行横向跳一下", async () => {
    const empty = render(
      <Field
        label="P&L"
        value=""
        onChangeText={vi.fn()}
        left={<Text testID="minus">-</Text>}
        onClear={vi.fn()}
      />,
    );
    const emptyBox = String(getBox(empty.container).props.className);
    await act(async () => empty.unmount());

    const typed = render(
      <Field
        label="P&L"
        value="1"
        onChangeText={vi.fn()}
        left={<Text testID="minus">-</Text>}
        onClear={vi.fn()}
      />,
    );
    const typedBox = String(getBox(typed.container).props.className);
    await act(async () => typed.unmount());

    expect(emptyBox).toContain("gap-2");
    expect(typedBox).toContain("gap-2");
  });

  it("值默认 mono（本件主要服务数值输入，搜索走 SearchField）", async () => {
    const renderer = render(<Field label="Amount" value="1" onChangeText={vi.fn()} />);

    expect(String(getInput(renderer.container).props.className)).toContain("font-mono-bold");
    await act(async () => renderer.unmount());
  });

  it("mono={false} 换普通字体（邮箱这类非数值内容，照稿）", async () => {
    const renderer = render(
      <Field label="Enter your email" value="a@b.c" onChangeText={vi.fn()} mono={false} />,
    );

    const className = String(getInput(renderer.container).props.className);
    expect(className).toContain("font-semibold");
    expect(className).not.toContain("font-mono");
    await act(async () => renderer.unmount());
  });

  it("输入行为档（键盘 / 自动填充 / 提交键）原样透传给输入本体，不被原语吃掉", async () => {
    const onSubmitEditing = vi.fn();
    const renderer = render(
      <Field
        label="Enter your email"
        value=""
        onChangeText={vi.fn()}
        inputMode="email"
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        textContentType="emailAddress"
        returnKeyType="go"
        onSubmitEditing={onSubmitEditing}
        secureTextEntry
      />,
    );

    const input = getInput(renderer.container).props;
    expect(input.secureTextEntry).toBe(true);
    expect(input.inputMode).toBe("email");
    expect(input.keyboardType).toBe("email-address");
    expect(input.autoCapitalize).toBe("none");
    expect(input.autoCorrect).toBe(false);
    expect(input.autoComplete).toBe("email");
    expect(input.textContentType).toBe("emailAddress");
    expect(input.returnKeyType).toBe("go");
    expect(input.onSubmitEditing).toBe(onSubmitEditing);
    expect(
      renderer.container.queryAll((element) => element.props.accessibilityLabel === "Show"),
    ).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("secure 自己管遮显：默认遮住，点眼睛切到明文并改读屏名", async () => {
    const renderer = render(
      <Field label="API key" value="sk-test" onChangeText={vi.fn()} secure />,
    );

    expect(getInput(renderer.container).props.secureTextEntry).toBe(true);
    const eye = renderer.container.queryAll(
      (element) => element.props.accessibilityLabel === "Show",
    )[0];
    expect(eye?.props.accessibilityRole).toBe("button");
    act(() => (eye?.props.onPress as () => void)());
    expect(getInput(renderer.container).props.secureTextEntry).toBe(false);
    expect(
      renderer.container.queryAll((element) => element.props.accessibilityLabel === "Hide"),
    ).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("绑的是 Input：渲染出裸 TextInput，并拿到主题 placeholder 色与 testID", async () => {
    const renderer = render(
      <Field label="Trigger price" testID="tpsl-trigger-input" value="" onChangeText={vi.fn()} />,
    );

    const input = getInput(renderer.container);
    expect(input.props.placeholderTextColor).toBe("#6b7280");
    expect(input.props.testID).toBe("tpsl-trigger-input");
    await act(async () => renderer.unmount());
  });

  it("清除键只在有值时出现，按下回调调用方", async () => {
    const onClear = vi.fn();
    const empty = render(
      <Field
        label="Close size"
        value=""
        onChangeText={vi.fn()}
        onClear={onClear}
        clearTestID="close-size-clear"
      />,
    );
    expect(
      empty.container.queryAll((element) => element.props.testID === "close-size-clear"),
    ).toHaveLength(0);
    await act(async () => empty.unmount());

    const filled = render(
      <Field
        label="Close size"
        value="1"
        onChangeText={vi.fn()}
        onClear={onClear}
        clearTestID="close-size-clear"
      />,
    );
    const clear = filled.container.queryAll(
      (element) => element.props.testID === "close-size-clear",
    )[0];
    if (clear === undefined) throw new Error("Missing clear control");
    await act(async () => clear.props.onPress());
    expect(onClear).toHaveBeenCalledTimes(1);
    await act(async () => filled.unmount());
  });

  it("单位文本 / left / right 槽原样渲染，right 覆盖 unit", async () => {
    const renderer = render(
      <Field
        label="P&L"
        value="1"
        onChangeText={vi.fn()}
        unit="USDC"
        left={<Text testID="left-slot">-</Text>}
        right={<Text testID="right-slot">%</Text>}
      />,
    );

    const container = renderer.container;
    expect(container.queryAll((element) => element.props.testID === "left-slot")).toHaveLength(1);
    expect(container.queryAll((element) => element.props.testID === "right-slot")).toHaveLength(1);
    // unit 被 right 顶掉后不该再渲染出那段文本
    expect(
      container.queryAll((element) => element.type === "Text" && element.props.children === "USDC"),
    ).toHaveLength(0);
    await act(async () => renderer.unmount());

    const withUnit = render(<Field label="Amount" value="1" onChangeText={vi.fn()} unit="USDC" />);
    expect(
      withUnit.container.queryAll(
        (element) => element.type === "Text" && element.props.children === "USDC",
      ),
    ).toHaveLength(1);
    await act(async () => withUnit.unmount());
  });

  it("数字键盘（decimal-pad）自动补上「完成」条，不进公开 props（SIGLA-790）", async () => {
    const renderer = render(
      <Field label="Amount" value="" onChangeText={vi.fn()} keyboardType="decimal-pad" />,
    );

    expect(getInput(renderer.container).props.inputAccessoryViewButtonLabel).toBe("Done");
    await act(async () => renderer.unmount());
  });

  it("非数字键盘（默认）不出条，行为零变化", async () => {
    const renderer = render(<Field label="Enter your email" value="" onChangeText={vi.fn()} />);

    expect(getInput(renderer.container).props.inputAccessoryViewButtonLabel).toBeUndefined();
    await act(async () => renderer.unmount());
  });
});
