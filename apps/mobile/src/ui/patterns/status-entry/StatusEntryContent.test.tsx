import { act, type ReactElement } from "react";
import { View } from "react-native";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { PlatformContext, type MobilePlatform } from "../../../platform/theme/themeState.ts";
import { StatusEntryContent } from "./StatusEntryContent.tsx";

vi.mock("react-native", () => ({
  Text: "Text",
  View: "View",
  StyleSheet: { create: <T,>(styles: T) => styles },
}));

/** 按渲染顺序列出 Text 文字与状态点占位，看出状态点落在哪一行、各段用什么字号与颜色。 */
function layout(platform: MobilePlatform) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const node: ReactElement = (
    <StatusEntryContent
      title={<View testID="title" />}
      status={<View testID="dot" />}
      time="12m"
      request="要继续吗？"
      meta="sigo · Mac"
    />
  );
  act(() => renderer.render(<PlatformContext value={platform}>{node}</PlatformContext>));
  const lines = renderer.container.children.map((line) =>
    typeof line === "string"
      ? line
      : line.type === "Text"
        ? `${line.props.className}:${[line.props.children].flat().join("")}`
        : line.children
            .map((part) =>
              typeof part === "string"
                ? part
                : part.type === "Text"
                  ? `${part.props.className}:${[part.props.children].flat().join("")}`
                  : part.props.testID,
            )
            .join(" | "),
  );
  act(() => renderer.unmount());
  return lines;
}

describe("StatusEntryContent 按平台对齐 IOSInbox / AndroidInbox 画板", () => {
  it("iOS：状态点跟在标题后，时长 body 字号", () => {
    expect(layout("ios")).toEqual([
      "title | dot | text-body text-fg-subtle:12m",
      "text-body text-fg-request:要继续吗？",
      "shrink text-label text-fg-subtle:sigo · Mac",
    ]);
  });

  it("Android：状态点在说明行前，时长 label 字号；请求摘要两端同一 token 槽", () => {
    expect(layout("android")).toEqual([
      "title | text-label text-fg-subtle:12m",
      "text-body text-fg-request:要继续吗？",
      "dot | shrink text-label text-fg-subtle:sigo · Mac",
    ]);
  });
});
