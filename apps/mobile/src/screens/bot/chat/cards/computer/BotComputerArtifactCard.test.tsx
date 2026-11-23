// 云电脑产物卡（SIGLA-2210）：图片内联预览 + 下载；其它类型文件名 / 大小 / 下载；html 只下载说明。
import { act } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ComputerArtifactCard as ArtifactCard } from "@sigla/execution-target";

import { BotComputerArtifactCard } from "./BotComputerArtifactCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("expo-image", () => ({ Image: "ExpoImage" }));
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
  useThemeColors: () => ({ foreground: "#fff" }),
}));
vi.mock("../../../../../ui", () => ({
  Button: "Button",
  Icon: "Icon",
  Spinner: "Spinner",
}));
vi.mock("../../../../../platform/bot/artifactFile", () => ({
  artifactPreviewUri: vi.fn(),
  shareArtifactBlob: vi.fn(),
}));
const IMAGE: ArtifactCard = {
  kind: "computer.artifact",
  artifactId: "art-1",
  name: "Funding",
  fileName: "funding.png",
  mime: "image/png",
  sizeBytes: 142 * 1024,
  preview: true,
  executionTarget: { kind: "computer" },
};

const HTML: ArtifactCard = {
  kind: "computer.artifact",
  artifactId: "art-2",
  name: "Funding report",
  fileName: "funding-report.html",
  mime: "text/html",
  sizeBytes: 212 * 1024,
  preview: false,
  executionTarget: { kind: "computer" },
};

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

describe("BotComputerArtifactCard（mobile）", () => {
  it("图片：内联预览 + 文件名 / 大小 / 下载", () => {
    const onDownload = vi.fn();
    const tree = render(
      <BotComputerArtifactCard
        card={IMAGE}
        imageUri="data:image/png;base64,AAAA"
        onDownload={onDownload}
      />,
    );
    const image = tree.queryAll((node) => node.type === "ExpoImage")[0];
    expect(image?.props).toMatchObject({
      contentFit: "contain",
      cachePolicy: "memory-disk",
      accessibilityLabel: "Funding",
    });
    expect(textOf(tree)).toContain("Funding");
    expect(textOf(tree)).toContain("142 KB");
    const download = tree.queryAll((node) => node.props["testID"] === "bot-artifact-download")[0];
    act(() => (download?.props["onPress"] as () => void)());
    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it("非图片：扩展名徽标 + 文件名 + 大小 + Download；html 只下载说明", () => {
    const tree = render(<BotComputerArtifactCard card={HTML} />);
    expect(textOf(tree)).toContain("HTML");
    expect(textOf(tree)).toContain("Funding report");
    expect(textOf(tree)).toContain("212 KB");
    const download = tree.queryAll((node) => node.type === "Button")[0];
    expect(flatten(download!)).toContain("Download");
    expect(textOf(tree)).toContain("HTML files download only. Sigla won’t open them.");
  });

  it("预览取不到：退回文件行，不显示 loading；下载失败给可重试文案", () => {
    const tree = render(
      <BotComputerArtifactCard
        card={IMAGE}
        previewFailed
        downloadFailed
        imageUri="data:image/png;base64,AAAA"
      />,
    );
    expect(tree.queryAll((node) => node.type === "ExpoImage")).toHaveLength(0);
    expect(textOf(tree)).toContain("PNG");
    expect(textOf(tree)).not.toContain("Loading preview…");
    expect(textOf(tree)).toContain("Couldn’t download the file. Try again.");
  });
});
