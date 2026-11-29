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

  it("卡片整体是装饰：不进读屏、不可点，卡内没有跳转或演示入口", () => {
    const renderer = render(<WelcomeSamplePreview />);
    const card = renderer.container.queryAll(
      (element) => element.props.testID === "welcome-samples",
    )[0];
    expect(card?.props.pad).toBe("none");
    expect(card?.props.radius).toBe("grouped");
    expect(
      renderer.container.queryAll((element) => element.props.accessibilityElementsHidden === true),
    ).toHaveLength(1);
    expect(
      renderer.container.queryAll(
        (element) => element.props.accessibilityRole === "button" || element.props.onPress,
      ),
    ).toHaveLength(0);
    act(() => renderer.unmount());
  });
});
