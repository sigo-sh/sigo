import { act, type ComponentProps, type ReactElement } from "react";
import { View } from "react-native";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { PlatformContext, type MobilePlatform } from "../../../platform/theme/themeState.ts";
import type { MobilePlatform as Platform } from "../../../platform/theme/themeState.ts";
import { SummaryCard } from "./SummaryCard.tsx";

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
  StyleSheet: {
    create: <T,>(styles: T) => styles,
    absoluteFill: {},
  },
}));
vi.mock("../../../platform/theme/useThemeColors.ts", () => ({
  useThemeColors: () => ({
    surfaceCard: "#1C1C1E",
    statusAttentionRing: "#F2A33A",
    accentDim: "#222",
  }),
}));

function render(node: ReactElement, platform: Platform) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(<PlatformContext value={platform}>{node}</PlatformContext>));
  return renderer;
}

function card(overrides: Partial<ComponentProps<typeof SummaryCard>> = {}) {
  return (
    <SummaryCard
      leading={<View testID="tile" />}
      title={<View testID="title" />}
      status={<View testID="dot" />}
      time="12m"
      request="要继续吗？"
      meta="sigo · Mac"
      onPress={() => {}}
      accessibilityLabel="终端，等你处理"
      testID="row"
      {...overrides}
    />
  );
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

function hasTestId(node: TestNode | undefined, testID: string): boolean {
  if (!node) return false;
  if (node.props.testID === testID) return true;
  return node.children.some((child) => isNode(child) && hasTestId(child, testID));
}

function textContent(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textContent).join("");
  if (isNode(value)) return textContent(value.children);
  return "";
}

/** 按渲染顺序列出 Text 文字与占位节点，看出状态点、时长和请求文本落在哪一行。 */
function layout(platform: MobilePlatform, node: ReactElement = card()) {
  const renderer = render(node, platform);
  const lines: string[] = [];
  function walk(element: TestNode) {
    if (element.type === "Text") {
      lines.push(`${String(element.props.className)}:${textContent(element.props.children)}`);
      return;
    }
    if (typeof element.type === "string" && element.props.testID && element.children.length === 0) {
      lines.push(String(element.props.testID));
      return;
    }
    for (const child of element.children) {
      if (typeof child === "string") lines.push(child);
      else if (isNode(child)) walk(child);
    }
  }
  for (const child of renderer.container.children) {
    if (typeof child === "string") lines.push(child);
    else if (isNode(child)) walk(child);
  }
  act(() => renderer.unmount());
  return lines;
}

describe("SummaryCard 按 IOSInbox / AndroidInbox 画板", () => {
  it("iOS：状态点在标题行，时长 body 字号，说明行在标题下", () => {
    expect(layout("ios")).toEqual([
      "tile",
      "title",
      "dot",
      "shrink text-body text-fg-subtle:12m",
      "shrink text-label text-fg-subtle:sigo · Mac",
      "text-body text-fg-request:要继续吗？",
    ]);
  });

  it("Android：状态点在说明行，时长 label 字号", () => {
    expect(layout("android")).toEqual([
      "tile",
      "title",
      "shrink text-label text-fg-subtle:12m",
      "dot",
      "shrink text-label text-fg-subtle:sigo · Mac",
      "text-body text-fg-request:要继续吗？",
    ]);
  });

  it("等你处理：请求带问号、放宽到三行，时长用注意色", () => {
    const renderer = render(card({ attention: true, request: "要继续吗？" }), "ios");
    const request = renderer.container.queryAll(
      (element) => element.type === "Text" && element.props.numberOfLines === 3,
    )[0];
    expect(request?.props.className).toBe("text-body text-fg");
    const prefix = renderer.container.queryAll(
      (element) => element.type === "Text" && element.props.children === "? ",
    )[0];
    expect(prefix?.props.className).toBe("font-semibold text-status-attention");
    expect(layout("ios", card({ attention: true }))).toContain(
      "shrink text-body font-semibold text-status-attention:12m",
    );
    act(() => renderer.unmount());
  });

  it("disabled 只拦点击，不淡化整张卡；淡化只看 dimmed", () => {
    function styleHasDim(value: unknown): boolean {
      if (Array.isArray(value)) return value.some(styleHasDim);
      if (typeof value !== "object" || value === null) return false;
      return "opacity" in value && value.opacity === 0.55;
    }
    const disabled = render(card({ disabled: true }), "ios");
    const enabled = render(card({ disabled: true, dimmed: true }), "ios");
    const rootStyle = (renderer: ReturnType<typeof render>) => {
      const root = renderer.container.children[0];
      return isNode(root) ? root.props.style : undefined;
    };
    expect(styleHasDim(rootStyle(disabled))).toBe(false);
    expect(styleHasDim(rootStyle(enabled))).toBe(true);
    act(() => disabled.unmount());
    act(() => enabled.unmount());
  });

  it("回复按键在跳转区之外：点键不会走整卡 onPress", () => {
    const renderer = render(
      card({
        footer: (
          <View testID="reply-keys">
            <View testID="reply-key-1" />
          </View>
        ),
      }),
      "ios",
    );
    const row = renderer.container.queryAll((element) => element.props.testID === "row")[0];
    const footer = renderer.container.queryAll(
      (element) => element.props.testID === "reply-keys",
    )[0];
    expect(row).toBeDefined();
    expect(footer).toBeDefined();
    expect(hasTestId(row, "reply-keys")).toBe(false);
    expect(hasTestId(footer, "reply-key-1")).toBe(true);
    act(() => renderer.unmount());
  });
});
