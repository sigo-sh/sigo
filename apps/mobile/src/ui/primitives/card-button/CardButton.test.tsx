import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { CardButton } from "./CardButton";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    mutedForeground: "#MUTED",
    short: "#SHORT",
    disabledText: "#DISABLED",
  }),
}));

function render(node: ReactElement) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function getButton(container: TestInstance): TestInstance {
  const [match, ...rest] = container.queryAll((el) => el.props.accessibilityRole === "button");
  expect(rest).toHaveLength(0);
  if (match === undefined) throw new Error("Missing button");
  return match;
}

function getLabel(container: TestInstance): TestInstance {
  const [match] = getButton(container).queryAll((el) => el.type === "Text");
  if (match === undefined) throw new Error("Missing label");
  return match;
}

function spinners(container: TestInstance): TestInstance[] {
  return getButton(container).queryAll((el) => el.type === "ActivityIndicator");
}

describe("CardButton", () => {
  it("渲染文案、透传 testID，点按触发 onPress", async () => {
    const onPress = vi.fn();
    const renderer = render(<CardButton label="Close" onPress={onPress} testID="pos-close" />);

    const button = getButton(renderer.container);
    expect(button.props.testID).toBe("pos-close");
    expect(String(getLabel(renderer.container).children)).toBe("Close");
    act(() => (button.props.onPress as () => void)());
    expect(onPress).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("icon 16px，颜色跟 tone；disabled 换成 disabledText", async () => {
    const plain = render(<CardButton label="Share" icon="share-outline" onPress={vi.fn()} />);
    const icon = plain.container.queryAll((el) => el.type === "Ionicons")[0];
    expect(icon?.props).toMatchObject({ name: "share-outline", size: 16, color: "#MUTED" });
    await act(async () => plain.unmount());

    const short = render(<CardButton label="Close" icon="close" tone="short" onPress={vi.fn()} />);
    expect(short.container.queryAll((el) => el.type === "Ionicons")[0]?.props.color).toBe("#SHORT");
    await act(async () => short.unmount());

    const dimmed = render(
      <CardButton label="Share" icon="share-outline" disabled onPress={vi.fn()} />,
    );
    expect(dimmed.container.queryAll((el) => el.type === "Ionicons")[0]?.props.color).toBe(
      "#DISABLED",
    );
    await act(async () => dimmed.unmount());
  });

  it("tone 决定文字色：默认次要文字色，short 为跌色", async () => {
    const plain = render(<CardButton label="Edit" onPress={vi.fn()} />);
    expect(String(getLabel(plain.container).props.className)).toContain("text-muted-foreground");
    await act(async () => plain.unmount());

    const short = render(<CardButton label="Cancel" tone="short" onPress={vi.fn()} />);
    expect(String(getLabel(short.container).props.className)).toContain("text-short");
    await act(async () => short.unmount());
  });

  it("disabled 只换字色不降整颗透明度：读屏报 disabled，按不动", async () => {
    const renderer = render(<CardButton label="Cancel" tone="short" disabled onPress={vi.fn()} />);

    const button = getButton(renderer.container);
    expect(String(button.props.className)).not.toMatch(/opacity-/);
    expect(String(button.props.className)).toContain("bg-fill-2");
    expect(String(getLabel(renderer.container).props.className)).toContain("text-disabled-text");
    expect(button.props.disabled).toBe(true);
    expect(button.props.accessibilityState).toEqual({ disabled: true, busy: false });
    await act(async () => renderer.unmount());
  });

  it("loading：文案前一颗 tone 同色的转圈，按不动、读屏报 busy，保持 tone 本色", async () => {
    const renderer = render(
      <CardButton label="Canceling…" tone="short" loading disabled onPress={vi.fn()} />,
    );

    const button = getButton(renderer.container);
    const [spinner] = spinners(renderer.container);
    expect(spinner?.props.color).toBe("#SHORT");
    expect(button.props.disabled).toBe(true);
    expect(button.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(String(getLabel(renderer.container).props.className)).toContain("text-short");
    await act(async () => renderer.unmount());
  });

  it("不在途时无转圈", async () => {
    const renderer = render(<CardButton label="Close" onPress={vi.fn()} />);
    expect(spinners(renderer.container)).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("两档同为 iOS regular 高 34.33 的胶囊，上下补到 44 命中区（ADR-0203 决策 5）", async () => {
    for (const size of ["md", "sm"] as const) {
      const renderer = render(<CardButton size={size} label="Close" onPress={vi.fn()} />);
      const button = getButton(renderer.container);
      expect(button.props.style).toEqual({ height: 34.33, borderRadius: 17.165 });
      expect(button.props.hitSlop).toEqual({ top: 5, bottom: 5 });
      await act(async () => renderer.unmount());
    }
  });
});
