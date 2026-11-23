import { act, type ReactElement } from "react";
import { Text, View } from "react-native";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { TransDefaultComponent } from "../../../platform/i18n/transDefaultComponent";
import { Button } from "./Button";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    short: "#SHORT",
    disabledText: "#DISABLED",
    primary: "#PRIMARY",
    info: "#INFO",
    mutedForeground: "#MUTED",
    primaryForeground: "#ON_PRIMARY",
    onFill: "#ON_FILL",
    foreground: "#FOREGROUND",
  }),
}));

// `<Trans>文案</Trans>` 在 RN 下渲染出来的就是 `<TransDefaultComponent>文案</TransDefaultComponent>`
// （macro 把子节点编成 message prop，运行时 Trans 再交给 I18nProvider 的 defaultComponent）。
// 这里直接拿**生产同一个**默认组件当 children，而不是写 `<Trans>`：源 catalog（`packages/i18n-catalog/lingui.config.ts`）的 include
// 覆盖整个 `src`，任何形态的 Trans（macro 或带字面 id 的运行时件）都会把测试文件行号抽进 17 份
// .po 的 `#:` 引用。被测的那条缝是「元素 children 经过默认组件后还剩不剩变体样式」，
// 换成裸字符串就把它抹掉了，用默认组件本体则一个字都不少。

function getButton(container: TestInstance): TestInstance {
  const matches = container.queryAll((element) => element.props.accessibilityRole === "button");
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error("Missing button");
  return match;
}

/** 按钮内**最外**那层 Text —— 变体色 / 字号 / 字重挂在它身上，内层元素靠 RN 的 Text 继承吃到。 */
function getLabelText(container: TestInstance): TestInstance {
  const matches = getButton(container).queryAll((element) => element.type === "Text", {
    matchDeepestOnly: false,
  });
  const match = matches[0];
  if (match === undefined) throw new Error("Missing label Text");
  return match;
}

/** `style` 是 `[调用点 style, 内部圆角 style]` 数组，拍平成单个对象读取最终生效值。 */
function flattenStyle(style: unknown): Record<string, unknown> {
  const layers = Array.isArray(style) ? style : [style];
  return Object.assign({}, ...layers.filter((layer) => layer !== undefined && layer !== null));
}

function renderButton(node: ReactElement) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

describe("Button", () => {
  it("暴露 button role 与调用方提供的无障碍名称", async () => {
    const renderer = renderButton(<Button accessibilityLabel="Close">Close</Button>);

    expect(getButton(renderer.container).props.accessibilityLabel).toBe("Close");
    await act(async () => renderer.unmount());
  });

  it("元素 children（Lingui <Trans> 渲染出的默认组件）也拿到变体色 / 字号 / 字重", async () => {
    const renderer = renderButton(
      <Button variant="buy">
        <TransDefaultComponent>Place Order</TransDefaultComponent>
      </Button>,
    );

    const className = String(getLabelText(renderer.container).props.className);
    expect(className).toContain("text-on-fill");
    expect(className).toContain("font-bold");
    expect(className).toContain("text-title");
    await act(async () => renderer.unmount());
  });

  it("sub 跟在主文案下：mono 500 / caption / 14，颜色跟变体，不另起盒子让主文案掉出字重", async () => {
    const renderer = renderButton(
      <Button variant="buy" sub="0.25 BTC">
        Buy / Long
      </Button>,
    );
    const texts = getButton(renderer.container).queryAll((element) => element.type === "Text");
    expect(texts).toHaveLength(2);
    expect(String(texts[0]?.props.className)).toContain("font-bold");
    expect(String(texts[0]?.props.className)).toContain("text-on-fill");
    expect(texts[0]?.children.join("")).toBe("Buy / Long");
    expect(String(texts[1]?.props.className)).toContain("font-mono-medium");
    expect(String(texts[1]?.props.className)).toContain("text-caption");
    expect(String(texts[1]?.props.className)).toContain("leading-[14px]");
    expect(String(texts[1]?.props.className)).toContain("text-on-fill");
    expect(texts[1]?.children.join("")).toBe("0.25 BTC");
    const column = getButton(renderer.container).queryAll((element) => element.type === "View")[0];
    expect(String(column?.props.className)).toContain("gap-[1px]");
    await act(async () => renderer.unmount());
  });

  // SIGLA-2170：预测市场 Yes / No 吃结果色填充（不随配色偏好翻转的独立槽），不复用涨跌填充；字同 up/down 走 on-fill
  it.each([
    ["outcomeYes", "bg-outcome-yes-fill"],
    ["outcomeNo", "bg-outcome-no-fill"],
  ] as const)("variant=%s 底吃 %s、字与副标走 on-fill", async (variant, bg) => {
    const renderer = renderButton(
      <Button variant={variant} sub="10 shares">
        Buy
      </Button>,
    );
    const className = String(getButton(renderer.container).props.className);
    expect(className).toContain(bg);
    expect(className).not.toMatch(/bg-(long|short)-fill/);
    const texts = getButton(renderer.container).queryAll((element) => element.type === "Text");
    expect(String(texts[0]?.props.className)).toContain("text-on-fill");
    expect(String(texts[1]?.props.className)).toContain("text-on-fill");
    await act(async () => renderer.unmount());
  });

  it("sub 为 null 时保持单行", async () => {
    const renderer = renderButton(
      <Button variant="sell" sub={null}>
        Sell
      </Button>,
    );
    expect(
      getButton(renderer.container).queryAll((element) => element.type === "Text"),
    ).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("字符串 children 与元素 children 拿到逐字相同的文字样式", async () => {
    const stringRenderer = renderButton(<Button variant="sell">Sell</Button>);
    const stringClassName = String(getLabelText(stringRenderer.container).props.className);
    await act(async () => stringRenderer.unmount());

    const elementRenderer = renderButton(
      <Button variant="sell">
        <TransDefaultComponent>Sell</TransDefaultComponent>
      </Button>,
    );
    expect(String(getLabelText(elementRenderer.container).props.className)).toBe(stringClassName);
    await act(async () => elementRenderer.unmount());
  });

  it("默认组件不再硬写 font-normal 压掉父级字重", async () => {
    const renderer = renderButton(
      <Button variant="buy">
        <TransDefaultComponent>Place Order</TransDefaultComponent>
      </Button>,
    );

    const texts = getButton(renderer.container).queryAll((element) => element.type === "Text");
    expect(texts.length).toBeGreaterThan(1);
    for (const text of texts.slice(1)) {
      expect(String(text.props.className ?? "")).not.toContain("font-normal");
    }
    await act(async () => renderer.unmount());
  });

  it("disabled 只降底不降字：容器换中性面、文字换专用前景，不再整颗 opacity-40", async () => {
    const renderer = renderButton(
      <Button variant="primary" disabled>
        Enter an amount
      </Button>,
    );

    const button = getButton(renderer.container);
    expect(String(button.props.className)).not.toContain("opacity-40");
    expect(String(button.props.className)).toContain("bg-fill-2");
    expect(String(button.props.className)).not.toContain("bg-primary");
    expect(String(getLabelText(renderer.container).props.className)).toContain(
      "text-disabled-text",
    );
    await act(async () => renderer.unmount());
  });

  it("自带排版的盒子 children（图标行 / spinner）不被塞进 Text，原样渲染", async () => {
    const renderer = renderButton(
      <Button variant="secondary">
        <View>
          <Text className="text-foreground">Share address</Text>
        </View>
      </Button>,
    );

    const button = getButton(renderer.container);
    // 直接子节点仍是 View（套了外层 Text 就成 inline view，容器的 flex-row / gap 会落空）。
    expect(
      button.children.map((child) => (typeof child === "string" ? child : child.type)),
    ).toEqual(["View"]);
    await act(async () => renderer.unmount());
  });

  it("loading：文案前加一颗转圈，按不动，读屏报 busy + disabled", async () => {
    const onPress = vi.fn();
    const renderer = renderButton(
      <Button variant="primary" loading onPress={onPress}>
        Signing… (1/2)
      </Button>,
    );

    const button = getButton(renderer.container);
    expect(
      button.children.map((child) => (typeof child === "string" ? child : child.type)),
    ).toEqual(["ActivityIndicator", "Text"]);
    expect(String(getLabelText(renderer.container).children)).toContain("Signing… (1/2)");
    expect(button.props.disabled).toBe(true);
    expect(button.props.accessibilityState).toEqual({ disabled: true, busy: true });
    await act(async () => renderer.unmount());
  });

  it("不在途时无转圈，accessibilityState 不报 busy", async () => {
    const renderer = renderButton(<Button variant="primary">Submit</Button>);

    const button = getButton(renderer.container);
    expect(button.queryAll((el) => el.type === "ActivityIndicator")).toHaveLength(0);
    expect(button.props.accessibilityState).toEqual({ disabled: false, busy: false });
    await act(async () => renderer.unmount());
  });

  // 转圈色与同颗按钮的文字色同源：buy / sell 都在 on-fill 填充面上（SIGLA-1594 修掉 down 变体转圈取 foreground 的漂移）。
  describe.each([
    ["primary", "#ON_PRIMARY"],
    ["buy", "#ON_FILL"],
    ["sell", "#ON_FILL"],
    ["outcomeYes", "#ON_FILL"],
    ["outcomeNo", "#ON_FILL"],
    ["secondary", "#FOREGROUND"],
    ["outline", "#FOREGROUND"],
    ["ghost", "#INFO"],
    ["destructive", "#SHORT"],
    ["link", "#INFO"],
  ] as const)("variant=%s 在途", (variant, color) => {
    it(`转圈色由 variant 推导为 ${color}`, async () => {
      const renderer = renderButton(
        <Button variant={variant} loading>
          Label
        </Button>,
      );

      const [spinner] = getButton(renderer.container).queryAll(
        (el) => el.type === "ActivityIndicator",
      );
      expect(spinner?.props.color).toBe(color);
      await act(async () => renderer.unmount());
    });
  });

  it("loading 压过 disabled 的视觉：保持变体本色，不降成 disabled 灰面", async () => {
    const renderer = renderButton(
      <Button variant="buy" loading disabled>
        Confirm Buy
      </Button>,
    );

    const button = getButton(renderer.container);
    expect(String(button.props.className)).toContain("bg-long-fill");
    expect(String(button.props.className)).not.toContain("bg-fill-2");
    expect(String(getLabelText(renderer.container).props.className)).toContain("text-on-fill");
    expect(button.props.disabled).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("disabled 的 ghost 变体不长出填充面（它本就是纯文字按钮）", async () => {
    const renderer = renderButton(
      <Button variant="ghost" disabled>
        Back
      </Button>,
    );

    const className = String(getButton(renderer.container).props.className);
    expect(className).toContain("bg-transparent");
    expect(className).not.toContain("bg-fill-2");
    await act(async () => renderer.unmount());
  });

  // iOS `controlSize` 三档实测（ADR-0203 决策 5，FINDINGS §7）：高 / 胶囊圆角 / 补到 44 的命中区；字号仍走 ADR-0186 阶梯。
  describe.each([
    ["small", 28, "text-label", 14, 8],
    ["regular", 34.33, "text-body", 17.165, 5],
    ["large", 50.33, "text-title", 25.165, 0],
  ] as const)("size=%s（高 %dpx）", (size, height, textClass, radius, slop) => {
    it(`高 ${height} / ${textClass} / px-[12px] / 胶囊圆角 ${radius} / 上下补 ${slop}`, async () => {
      const renderer = renderButton(<Button size={size}>Label</Button>);

      const button = getButton(renderer.container);
      expect(String(button.props.className)).toContain("px-[12px]");
      expect(String(getLabelText(renderer.container).props.className)).toContain(textClass);
      expect(flattenStyle(button.props.style)).toMatchObject({ height, borderRadius: radius });
      expect(button.props.hitSlop).toEqual({ top: slop, bottom: slop, left: 0, right: 0 });

      await act(async () => renderer.unmount());
    });
  });

  it("不传 size 时默认档为 large（50.33 高 / title 档字号）", async () => {
    const renderer = renderButton(<Button>Label</Button>);

    const button = getButton(renderer.container);
    expect(String(getLabelText(renderer.container).props.className)).toContain("text-title");
    expect(flattenStyle(button.props.style)).toMatchObject({ height: 50.33 });

    await act(async () => renderer.unmount());
  });

  it("胶囊圆角跟高度走，调用点传 style.borderRadius 也不能覆盖", async () => {
    const renderer = renderButton(
      <Button size="regular" style={{ borderRadius: 999 }}>
        Label
      </Button>,
    );

    const button = getButton(renderer.container);
    expect(flattenStyle(button.props.style)).toMatchObject({ borderRadius: 17.165 });

    await act(async () => renderer.unmount());
  });

  it("leftIcon / rightIcon 排在文案两侧，颜色随 variant、不进读屏", async () => {
    const renderer = renderButton(
      <Button variant="primary" leftIcon="wallet-outline" rightIcon="arrow-forward">
        Connect wallet
      </Button>,
    );

    const button = getButton(renderer.container);
    expect(
      button.children.map((child) => (typeof child === "string" ? child : child.type)),
    ).toEqual(["Ionicons", "Text", "Ionicons"]);
    const icons = button.queryAll((el) => el.type === "Ionicons");
    expect(icons.map((icon) => icon.props.name)).toEqual(["wallet-outline", "arrow-forward"]);
    expect(icons.every((icon) => icon.props.color === "#ON_PRIMARY")).toBe(true);
    expect(icons.every((icon) => icon.props.accessible === false)).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("loading 时左图标让位给转圈", async () => {
    const renderer = renderButton(
      <Button variant="secondary" leftIcon="trash-outline" loading>
        Removing…
      </Button>,
    );

    const button = getButton(renderer.container);
    expect(button.queryAll((el) => el.type === "Ionicons")).toHaveLength(0);
    expect(button.queryAll((el) => el.type === "ActivityIndicator")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("disabled 时图标与文字同换 disabled 前景色", async () => {
    const renderer = renderButton(
      <Button variant="link" leftIcon="download-outline" disabled>
        Export
      </Button>,
    );

    const [icon] = getButton(renderer.container).queryAll((el) => el.type === "Ionicons");
    expect(icon?.props.color).toBe("#DISABLED");
    expect(String(getLabelText(renderer.container).props.className)).toContain(
      "text-disabled-text",
    );
    await act(async () => renderer.unmount());
  });

  it("destructive：淡危险底 + 危险字", async () => {
    const renderer = renderButton(<Button variant="destructive">Remove</Button>);

    expect(String(getButton(renderer.container).props.className)).toContain("bg-short-wash");
    expect(String(getLabelText(renderer.container).props.className)).toContain("text-short");
    await act(async () => renderer.unmount());
  });

  it("link：强调色（--info）纯文字、无填充面、无横向内边距（与上下文左对齐）", async () => {
    const renderer = renderButton(
      <Button variant="link" size="regular">
        Clear filters
      </Button>,
    );

    const className = String(getButton(renderer.container).props.className);
    expect(className).toContain("bg-transparent");
    expect(className).not.toContain("px-[12px]");
    // 纯文字档四周至少补 8，regular 高 34.33 时上下补到 44 只需 5，取大者
    expect(getButton(renderer.container).props.hitSlop).toEqual({
      top: 8,
      bottom: 8,
      left: 8,
      right: 8,
    });
    expect(String(getLabelText(renderer.container).props.className)).toContain("text-info");
    await act(async () => renderer.unmount());
  });

  it("有填充面的变体保留横向内边距、large 已达 44 不补横向 hitSlop", async () => {
    const renderer = renderButton(<Button variant="secondary">Retry</Button>);

    const button = getButton(renderer.container);
    expect(String(button.props.className)).toContain("px-[12px]");
    expect(button.props.hitSlop).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });
    await act(async () => renderer.unmount());
  });

  it("className 透传到容器（布局类）", async () => {
    const renderer = renderButton(<Button className="mt-2 self-start">Label</Button>);

    expect(String(getButton(renderer.container).props.className)).toContain("mt-2 self-start");
    await act(async () => renderer.unmount());
  });
});
