import { act, type ReactElement } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { WelcomeSamplePreview } from "./welcome-sample.tsx";

vi.mock("react-native", () => ({
  Text: "Text",
  View: "View",
  StyleSheet: { create: <T,>(styles: T) => styles },
}));
// 只测本件的结构与文案，不把整个组件库（含原生模块）拉进测试环境。
vi.mock("../ui/index.ts", () => ({ Card: "Card", Divider: "Divider", StatusDot: "StatusDot" }));

function render(node: ReactElement) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function texts(renderer: ReturnType<typeof render>): string[] {
  return renderer.container
    .queryAll((element) => element.type === "Text")
    .map((element) => [element.props.children].flat().join(""));
}

interface TestNode {
  type: unknown;
  props: Record<string, unknown>;
  children: unknown[];
}

function isNode(value: unknown): value is TestNode {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    "props" in value &&
    "children" in value
  );
}

function textContent(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textContent).join("");
  if (isNode(value)) return textContent(value.children);
  return "";
}

/**
 * 按 React Native 的读屏规则生成可读文本：`accessibilityElementsHidden` 或
 * `importantForAccessibility="no-hide-descendants"` 的整棵子树都不念。
 */
function screenReaderTexts(renderer: ReturnType<typeof render>): string[] {
  function walk(node: TestNode): string[] {
    if (
      node.props.accessibilityElementsHidden === true ||
      node.props.importantForAccessibility === "no-hide-descendants"
    )
      return [];
    if (node.type === "Text") return [textContent(node.props.children)];
    return node.children.flatMap((child) => (isNode(child) ? walk(child) : []));
  }
  return renderer.container.children.flatMap((child) => (isNode(child) ? walk(child) : []));
}

describe("欢迎页示例摘要卡按 IOSStateEmpty 画板", () => {
  it("两张卡的 agent、摘要与电脑与画板一致，并带一行「示例」说明", () => {
    const renderer = render(<WelcomeSamplePreview />);
    expect(texts(renderer)).toEqual([
      "示例 · 登录后这里会显示你的 agent",
      "claude · sigo",
      "推进 done 吗？",
      "MacBook Pro",
      "codex · edgex-web",
      "跑测试中 · 3 分钟",
      "vps-tokyo",
    ]);
    act(() => renderer.unmount());
  });

  it("读屏树只有「示例」说明：iOS 与 Android 的隐藏属性都盖住整张卡", () => {
    const renderer = render(<WelcomeSamplePreview />);
    const card = renderer.container.queryAll(
      (element) => element.props.testID === "welcome-samples",
    )[0];
    expect(card?.props.pad).toBe("none");
    expect(card?.props.radius).toBe("grouped");
    const hidden = renderer.container.queryAll(
      (element) => element.props.accessibilityElementsHidden === true,
    )[0];
    expect(hidden?.props.importantForAccessibility).toBe("no-hide-descendants");
    expect(textContent(hidden)).not.toContain("示例 · 登录后这里会显示你的 agent");
    expect(screenReaderTexts(renderer)).toEqual(["示例 · 登录后这里会显示你的 agent"]);
    expect(
      renderer.container.queryAll(
        (element) => element.props.accessibilityRole === "button" || element.props.onPress,
      ),
    ).toHaveLength(0);
    act(() => renderer.unmount());
  });
});
