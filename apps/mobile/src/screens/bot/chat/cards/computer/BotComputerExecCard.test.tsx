// 云电脑终端卡 / 状态行（SIGLA-2210）：运行中尾部 + Stop、完成折叠 / 展开、截断说明、超时 / 不可用 / 意外停机、
// 环境重建按原因分文案。组件测试只钉结构与行为（视觉归设计稿）。
import { act } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ComputerExecView } from "@sigla/execution-target";

import { BotComputerExecCard, BotComputerStatusLine } from "./BotComputerExecCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("@lingui/react", () => {
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, string> } | string,
  ) =>
    typeof message === "string"
      ? message
      : (message.message ?? message.id ?? "").replace(
          /\{(\w+)\}/g,
          (_match, key: string) => message.values?.[key] ?? `{${key}}`,
        );
  return {
    useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }),
    Trans: (props: { message?: string; id?: string; values?: Record<string, string> }) =>
      translate(props),
  };
});
vi.mock("../../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    text3: "#888",
    long: "#0f0",
    short: "#f00",
    warning: "#f80",
    foreground: "#fff",
  }),
}));
vi.mock("../../../../../ui", () => ({
  Button: "Button",
  Icon: "Icon",
  Spinner: "Spinner",
}));

let root: Root | null = null;

beforeEach(() => {
  root = null;
});

afterEach(() => {
  act(() => root?.unmount());
});

function render(element: React.ReactElement) {
  act(() => {
    root = createRoot();
    root.render(element);
  });
  return root!.container;
}

function flatten(node: TestInstance | string): string {
  return typeof node === "string" ? node : node.children.map(flatten).join("");
}

function textOf(tree: ReturnType<typeof render>): string {
  return tree
    .queryAll((node) => node.type === "Text")
    .map(flatten)
    .join(" | ");
}

function byTestID(tree: ReturnType<typeof render>, testID: string): TestInstance[] {
  return tree.queryAll((node) => node.props["testID"] === testID);
}

const BASE = {
  toolCallId: "c1",
  command: "python funding.py --coins BTC,ETH,HYPE",
  environmentRebuilt: null,
  executionTarget: { kind: "computer" },
  connectorReads: [],
} as const;

const OUTPUT = [
  { text: "Fetching fundingHistory BTC", error: false },
  { text: "720 rows", error: false },
  { text: "Traceback (most recent call last):", error: true },
];

describe("BotComputerExecCard（mobile）", () => {
  it("命令经 sigla connectors 读过连接：卡下沿一行汇总（SIGLA-2407）；没读过不出", () => {
    const view: ComputerExecView = {
      ...BASE,
      status: "exited",
      exitCode: 0,
      failed: false,
      durationMs: 1200,
      lines: [],
      truncated: null,
      defaultOpen: false,
      connectorReads: [
        { connector: "notion", title: "Notion", connection: "work", count: 12, errors: 1 },
      ],
    };
    const tree = render(<BotComputerExecCard view={view} />);
    expect(byTestID(tree, "bot-computer-exec-connector-reads")).not.toHaveLength(0);
    // 单测没装编译过的 catalog，复数按 ICU 原文出；断言连接名与「失败」段都在
    expect(textOf(tree)).toContain("Read Notion (work) · ");
    expect(textOf(tree)).toContain("failed");
    const plain = render(<BotComputerExecCard view={{ ...view, connectorReads: [] }} />);
    expect(byTestID(plain, "bot-computer-exec-connector-reads")).toHaveLength(0);
  });

  it("运行中：命令行、尾部最后 8 行、耗时走字、Stop 取消所在 Run；冷启动 > 2 s 前显示启动中", () => {
    const onStop = vi.fn();
    const tail = Array.from({ length: 10 }, (_v, index) => `line ${String(index)}`).join("\n");
    const tree = render(
      <BotComputerExecCard
        view={{ ...BASE, status: "running" }}
        liveTail={tail}
        starting
        onStop={onStop}
      />,
    );
    expect(byTestID(tree, "bot-computer-status-starting")).not.toHaveLength(0);
    expect(textOf(tree)).toContain("Starting computer…");
    expect(textOf(tree)).toContain("$ python funding.py --coins BTC,ETH,HYPE");
    expect(textOf(tree)).not.toContain("line 1");
    expect(textOf(tree)).toContain("line 9");
    const stop = tree.queryAll((node) => node.type === "Button")[0];
    expect(stop?.props).toMatchObject({ leftIcon: "stop" });
    act(() => (stop?.props["onPress"] as () => void)());
    expect(onStop).toHaveBeenCalledTimes(1);
    // 点过 Stop：当场切到 Stopped，不再显示运行中的尾部
    expect(textOf(tree)).toContain("Stopped");
    expect(byTestID(tree, "bot-computer-exec-live")).toHaveLength(0);
  });

  it("成功：默认折叠成一行摘要，展开看截断后的输出（按行说明）", () => {
    const view: ComputerExecView = {
      ...BASE,
      status: "exited",
      exitCode: 0,
      failed: false,
      durationMs: 6800,
      lines: OUTPUT,
      truncated: {
        shownChars: 1000,
        totalChars: 2000,
        shownLines: 40,
        totalLines: 1284,
      },
      defaultOpen: false,
    };
    const tree = render(<BotComputerExecCard view={view} />);
    expect(textOf(tree)).toContain("exit 0 · 6.8s");
    expect(byTestID(tree, "bot-computer-exec-output")).toHaveLength(0);
    const toggle = tree.queryAll((node) => node.type === "Pressable")[0];
    expect(toggle?.props).toMatchObject({ accessibilityLabel: "Show output" });
    act(() => (toggle?.props["onPress"] as () => void)());
    expect(byTestID(tree, "bot-computer-exec-output")).not.toHaveLength(0);
    expect(textOf(tree)).toContain("Output trimmed · showing 40 of 1,284 lines");
    expect(textOf(tree)).toContain("Traceback (most recent call last):");
  });

  it("非零退出码默认展开；超时另有上限说明", () => {
    const failed = render(
      <BotComputerExecCard
        view={{
          ...BASE,
          status: "exited",
          exitCode: 1,
          failed: true,
          durationMs: 2300,
          lines: OUTPUT,
          truncated: null,
          defaultOpen: true,
        }}
      />,
    );
    expect(textOf(failed)).toContain("exit 1 · 2.3s");
    expect(byTestID(failed, "bot-computer-exec-output")).not.toHaveLength(0);

    const timeout = render(
      <BotComputerExecCard
        view={{
          ...BASE,
          status: "timeout",
          timeoutSec: 120,
          lines: OUTPUT,
          truncated: null,
          defaultOpen: true,
        }}
      />,
    );
    expect(textOf(timeout)).toContain("Timed out · 120s");
    expect(textOf(timeout)).toContain(
      "Stopped at the 120 s limit. Above is what it printed before that.",
    );
  });

  it("Computer unavailable：busy 加 Try again later，其余只说这一步没跑", () => {
    const busy = render(
      <BotComputerExecCard view={{ ...BASE, status: "unavailable", busy: true }} />,
    );
    expect(textOf(busy)).toContain("Computer unavailable");
    expect(textOf(busy)).toContain("Try again later");
    expect(textOf(busy)).toContain("Your other bots are using all of your computer right now.");

    const unbounded = render(
      <BotComputerExecCard view={{ ...BASE, status: "unavailable", busy: false }} />,
    );
    expect(textOf(unbounded)).toContain("This step didn't run. Your bot will answer without it.");
  });

  it("意外停机：说明回到上次待机现场", () => {
    const tree = render(<BotComputerExecCard view={{ ...BASE, status: "interrupted" }} />);
    expect(textOf(tree)).toContain("Computer stopped unexpectedly");
    expect(textOf(tree)).toContain(
      "It’s back to how it was when it last went idle. Changes after that weren’t saved.",
    );
  });

  it("Run 摘要 cancelled + exit 137：刷新 / 换设备后仍显示 Stopped", () => {
    const tree = render(
      <BotComputerExecCard
        view={{
          ...BASE,
          status: "exited",
          exitCode: 137,
          failed: true,
          durationMs: 1000,
          lines: OUTPUT,
          truncated: null,
          defaultOpen: true,
        }}
        stoppedByRun
      />,
    );
    expect(textOf(tree)).toContain("Stopped");
    expect(textOf(tree)).not.toContain("exit 137");
    expect(textOf(tree)).toContain("You stopped this reply.");
  });
});

describe("BotComputerStatusLine（mobile）", () => {
  it("待机 / 启动中 / 环境已重建，reset 与其余原因分说文件去向", () => {
    expect(textOf(render(<BotComputerStatusLine status="idle" />))).toContain(
      "Computer is idle. Your files are kept.",
    );
    expect(textOf(render(<BotComputerStatusLine status="starting" />))).toContain(
      "Starting computer…",
    );
    expect(textOf(render(<BotComputerStatusLine status="rebuilt" />))).toContain(
      "Environment rebuilt. Your files are still there.",
    );
    expect(
      textOf(render(<BotComputerStatusLine status="rebuilt" rebuiltReason="reset" />)),
    ).toContain("Environment rebuilt. Its files were cleared.");
  });
});
