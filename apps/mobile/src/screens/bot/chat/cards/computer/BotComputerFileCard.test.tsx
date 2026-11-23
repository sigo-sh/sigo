// 云电脑文件卡（SIGLA-2210）：read 只给路径 + 行范围；write / edit 给路径 + diff、增删行数、余下折叠。
import { act } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ComputerFileView } from "@sigla/execution-target";

import { BotComputerFileCard } from "./BotComputerFileCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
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
    Plural: (props: { value: number; one: string; other: string }) =>
      (props.value === 1 ? props.one : props.other).replace("#", String(props.value)),
  };
});
vi.mock("../../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888" }),
}));
vi.mock("../../../../../ui", () => ({ Icon: "Icon" }));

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

describe("BotComputerFileCard（mobile）", () => {
  it("read_file：路径 + 行范围，不展示内容", () => {
    const view: ComputerFileView = {
      toolCallId: "read-1",
      executionTarget: { kind: "computer" },
      tool: "read",
      status: "done",
      path: "/workspace/notes/funding.md",
      firstLine: 1,
      lastLine: 40,
    };
    const tree = render(<BotComputerFileCard view={view} />);
    // 卡头执行端标签（SIGLA-2265）：云电脑一律「On the cloud computer」。
    expect(textOf(tree)).toContain("On the cloud computer");
    expect(textOf(tree)).toContain("Read");
    expect(textOf(tree)).toContain("/workspace/notes/funding.md");
    expect(textOf(tree)).toContain("Lines 1–40");
  });

  it("write_file：Created + 路径 + 新增行数 + diff 前 8 行，余下折叠", () => {
    const view: ComputerFileView = {
      toolCallId: "write-1",
      executionTarget: { kind: "computer" },
      tool: "write",
      status: "done",
      path: "/workspace/funding.py",
      verb: "created",
      adds: 48,
      dels: 0,
      rows: [{ sign: "+", text: "import pandas as pd" }],
      more: 40,
    };
    const tree = render(<BotComputerFileCard view={view} />);
    expect(textOf(tree)).toContain("Created");
    expect(textOf(tree)).toContain("/workspace/funding.py");
    expect(textOf(tree)).toContain("+48");
    expect(textOf(tree)).toContain("import pandas as pd");
    expect(byTestID(tree, "bot-computer-file-more")).not.toHaveLength(0);
    const toggle = tree.queryAll((node) => node.type === "Pressable")[0];
    expect(toggle?.props).toMatchObject({ accessibilityLabel: "Hide changes" });
    act(() => (toggle?.props["onPress"] as () => void)());
    expect(byTestID(tree, "bot-computer-file-diff")).toHaveLength(0);
  });

  it("edit_file：Edited + 增删行数与 diff 符号", () => {
    const view: ComputerFileView = {
      toolCallId: "edit-1",
      executionTarget: { kind: "computer" },
      tool: "edit",
      status: "done",
      path: "/workspace/funding.py",
      verb: "edited",
      adds: 2,
      dels: 1,
      rows: [
        { sign: " ", text: "    p = argparse.ArgumentParser()" },
        { sign: "-", text: '    p.add_argument("--coins", default="BTC,ETH")' },
        { sign: "+", text: '    p.add_argument("--coins", default="BTC,ETH,HYPE")' },
      ],
      more: 0,
    };
    const tree = render(<BotComputerFileCard view={view} />);
    expect(textOf(tree)).toContain("Edited");
    expect(textOf(tree)).toContain("+2");
    expect(textOf(tree)).toContain("−1");
    expect(textOf(tree)).toContain('default="BTC,ETH,HYPE"');
    expect(textOf(tree)).not.toContain("more line");
  });
});
