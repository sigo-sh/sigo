import { act, type ReactElement } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { TerminalConnectionBanner } from "./terminal-connection-banner.tsx";

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("./platform/theme/useThemeColors.ts", () => ({
  useThemeColors: () => ({
    statusAttention: "#ATTENTION",
    fg: "#FG",
    fgMuted: "#MUTED",
    fgDisabled: "#DISABLED",
  }),
}));

function render(node: ReactElement): Root {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function byTestID(renderer: Root, testID: string): TestInstance {
  const matches = renderer.container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

function textOf(node: TestInstance): string {
  return node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
}

const LAST_FRAME = new Date(2026, 10, 30, 9, 7, 0).getTime();

describe("TerminalConnectionBanner", () => {
  it("断流时用真实最后更新时间，并给出「重连」", () => {
    const renderer = render(
      <TerminalConnectionBanner
        issue={{ kind: "disconnected" }}
        lastFrameAt={LAST_FRAME}
        onRetry={vi.fn()}
      />,
    );
    expect(textOf(byTestID(renderer, "terminal-connection-banner"))).toContain(
      "连接中断，正在重连",
    );
    expect(textOf(byTestID(renderer, "terminal-connection-detail"))).toBe(
      "显示的是 09:07 的最后画面",
    );
    expect(textOf(byTestID(renderer, "terminal-connection-banner"))).toContain("重连");
  });

  it("首次连接失败没有旧画面时如实说明，不编造时间", () => {
    const renderer = render(
      <TerminalConnectionBanner issue={{ kind: "disconnected" }} onRetry={vi.fn()} />,
    );
    expect(textOf(byTestID(renderer, "terminal-connection-detail"))).toBe(
      "还没有收到可保留的终端画面。",
    );
  });

  it("终端失效不冒充普通重连，且读屏标签跟随「回到 Spaces」", () => {
    const onSpaces = vi.fn();
    const onRetry = vi.fn();
    const renderer = render(
      <TerminalConnectionBanner
        issue={{ kind: "unavailable" }}
        lastFrameAt={LAST_FRAME}
        onRetry={onRetry}
        onSpaces={onSpaces}
      />,
    );
    const banner = byTestID(renderer, "terminal-connection-banner");
    expect(textOf(banner)).toContain("终端链接已失效");
    expect(textOf(banner)).not.toContain("连接中断");
    expect(textOf(byTestID(renderer, "terminal-connection-detail"))).toBe(
      "这个终端已失效；显示的是 09:07 的最后画面",
    );
    const action = byTestID(renderer, "terminal-connection-banner-button");
    expect(action.props.accessibilityLabel).toBe("回到 Spaces");
    act(() => (action.props.onPress as () => void)());
    expect(onSpaces).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("iPad 失效只重查一次，第二次不再给无效按钮", () => {
    const renderer = render(
      <TerminalConnectionBanner issue={{ kind: "unavailable" }} onRetry={vi.fn()} />,
    );
    expect(byTestID(renderer, "terminal-connection-banner-button").props.accessibilityLabel).toBe(
      "重新检查",
    );

    const exhausted = render(
      <TerminalConnectionBanner issue={{ kind: "unavailable" }} retryExhausted onRetry={vi.fn()} />,
    );
    expect(
      exhausted.container.queryAll(
        (element) => element.props.testID === "terminal-connection-banner-button",
      ),
    ).toHaveLength(0);
  });

  it("正在重新连接时按钮转圈且不可重复点按", () => {
    const onRetry = vi.fn();
    const renderer = render(
      <TerminalConnectionBanner
        issue={{ kind: "disconnected" }}
        lastFrameAt={LAST_FRAME}
        reconnecting
        onRetry={onRetry}
      />,
    );
    const banner = byTestID(renderer, "terminal-connection-banner");
    expect(textOf(banner)).toContain("正在重新连接…");
    const action = byTestID(renderer, "terminal-connection-banner-button");
    expect(action.props.disabled).toBe(true);
    expect(action.props.accessibilityState).toMatchObject({ disabled: true, busy: true });
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("四范围横幅区分环境传输中断、本机 core 失联、机器目标掉线与身份失配", () => {
    const transport = render(
      <TerminalConnectionBanner
        issue={{ kind: "disconnected", scope: "transport" }}
        lastFrameAt={LAST_FRAME}
        onRetry={vi.fn()}
      />,
    );
    expect(textOf(byTestID(transport, "terminal-connection-banner"))).toContain(
      "环境连接中断，正在重连",
    );
    expect(textOf(byTestID(transport, "terminal-connection-detail"))).toContain(
      "中继或电脑连接中断；显示的是 09:07 的最后画面",
    );

    const localCore = render(
      <TerminalConnectionBanner
        issue={{ kind: "disconnected", scope: "local_core" }}
        lastFrameAt={LAST_FRAME}
        onRetry={vi.fn()}
      />,
    );
    expect(textOf(byTestID(localCore, "terminal-connection-banner"))).toContain(
      "本机 core 失联，正在重连",
    );
    expect(textOf(byTestID(localCore, "terminal-connection-detail"))).toContain(
      "Companion 正在重连本机 core",
    );

    const machineDown = render(
      <TerminalConnectionBanner
        issue={{ kind: "disconnected", scope: "machine_target", targetName: "alpha" }}
        lastFrameAt={LAST_FRAME}
        onRetry={vi.fn()}
      />,
    );
    expect(textOf(byTestID(machineDown, "terminal-connection-banner"))).toContain(
      "机器目标已断开，正在重连",
    );
    expect(textOf(byTestID(machineDown, "terminal-connection-detail"))).toContain(
      "alpha 暂时不可达，不影响本机与其他目标",
    );

    const onSpaces = vi.fn();
    const mismatch = render(
      <TerminalConnectionBanner
        issue={{
          kind: "disconnected",
          scope: "machine_target",
          targetName: "alpha",
          identityMismatch: true,
        }}
        lastFrameAt={LAST_FRAME}
        onRetry={vi.fn()}
        onSpaces={onSpaces}
      />,
    );
    expect(textOf(byTestID(mismatch, "terminal-connection-banner"))).toContain(
      "机器目标身份已变化",
    );
    expect(byTestID(mismatch, "terminal-connection-banner-button").props.accessibilityLabel).toBe(
      "回到 Spaces",
    );
  });
});
