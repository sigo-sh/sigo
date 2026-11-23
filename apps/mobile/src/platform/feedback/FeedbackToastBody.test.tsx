// 反馈 toast 自定义 renderer 单测（SIGLA-623）——a11y（引库省不掉的层）与 severity 四档的图标/色。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { FeedbackToastBody } from "./FeedbackToastBody";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
// 只替 ui 入口里的 Icon：入口真身会把全部原语（reanimated 等）拖进测试（SIGLA-1692）。
vi.mock("../../ui", () => ({ Icon: "Ionicons" }));
vi.mock("../theme/useThemeColors", () => ({
  useThemeColors: () => ({ long: "#LONG", short: "#SHORT", primary: "#ACCENT", shadow: "#SHADOW" }),
}));

function renderBody(message: string, severity: "success" | "error" | "warning" | "info") {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(<FeedbackToastBody message={message} severity={severity} />));
  return renderer.container;
}

function rootView(container: TestInstance): TestInstance {
  // 外层是 elevated 层的 ThemeScope 包裹 View，带 a11y 的那只才是 toast 本体；icon 是 Ionicons，不是 View。
  const matches = container.queryAll(
    (el) => el.type === "View" && el.props.accessibilityRole === "alert",
  );
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

function icon(container: TestInstance): TestInstance {
  const matches = container.queryAll((el) => el.type === "Ionicons");
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("FeedbackToastBody", () => {
  it.each([
    ["error", "assertive"],
    ["success", "polite"],
    ["warning", "polite"],
    ["info", "polite"],
  ] as const)("%s 档 accessibilityLiveRegion=%s", (severity, liveRegion) => {
    const view = rootView(renderBody("msg", severity));
    expect(view.props.accessibilityRole).toBe("alert");
    expect(view.props.accessibilityLiveRegion).toBe(liveRegion);
  });

  it("四档图标与色分档（沿用 colors.long / colors.short / colors.primary）", () => {
    const success = icon(renderBody("ok", "success"));
    expect(success.props).toMatchObject({ name: "checkmark-circle-outline", color: "#LONG" });

    const error = icon(renderBody("no", "error"));
    expect(error.props).toMatchObject({ name: "alert-circle-outline", color: "#SHORT" });

    const warning = icon(renderBody("warn", "warning"));
    expect(warning.props).toMatchObject({ name: "warning-outline", color: "#ACCENT" });

    const info = icon(renderBody("hi", "info"));
    expect(info.props).toMatchObject({ name: "information-circle-outline", color: "#ACCENT" });
  });

  it("icon 对读屏不可见（accessible=false），文本照常可读", () => {
    const container = renderBody("Order canceled", "success");
    expect(icon(container).props.accessible).toBe(false);
    const text = container.queryAll((el) => el.type === "Text");
    expect(text[0]?.children).toEqual(["Order canceled"]);
  });
});
