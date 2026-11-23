// 最新回测卡（SIGLA-1883 策略页；SIGLA-2189 对话里的策略摘要弹层也用，稿 `mobile-strategy` / `mobile-bot-chat-sheet-strategy`）：
// 标题「币 · 周期 · 杠杆 · last N months」，下面「vN · run <时间>」，右侧箭头，整卡点进完整报告。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { BacktestRecord } from "@sigla/strategy";

import { LatestBacktestCard } from "./DetailSections";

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
    useLingui: () => ({
      _: translate,
      i18n: { _: translate, locale: "en-US", number: (value: number) => String(value) },
    }),
    Trans: (props: { message?: string; id?: string; values?: Record<string, string> }) =>
      translate(props),
  };
});
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ long: "long", short: "short", text3: "text3" }),
}));
vi.mock("../../ui", () => {
  const passthrough = (name: string) =>
    function Passthrough({ children, ...props }: { children?: ReactNode }) {
      return createElement(name, props, children);
    };
  return {
    AreaCurve: "AreaCurve",
    Card: passthrough("Card"),
    Icon: "Icon",
    Row: "Row",
    Stat: "Stat",
    Tag: "Tag",
    toneClass: (tone: string) => `text-${tone}`,
  };
});

const DAY = 86_400_000;

const RECORD = {
  id: "bt1",
  versionId: "v3",
  config: { coin: "ETH", interval: "4h", leverage: 2 },
  requestedRange: { from: 0, to: 183 * DAY },
  createdAt: Date.UTC(2026, 10, 13, 7, 6),
  outcome: {
    status: "completed",
    result: {
      summary: {
        totalReturnPct: "9.84",
        maxDrawdownPct: "6.12",
        winRatePct: "61.54",
        tradeCount: 13,
      },
    },
  },
} as unknown as BacktestRecord;

function render(versionNumber: number | null, onPress = vi.fn()) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      <LatestBacktestCard
        record={RECORD}
        versionNumber={versionNumber}
        curve={null}
        onPress={onPress}
      />,
    ),
  );
  return { root: renderer.container, onPress };
}

const texts = (root: TestInstance) =>
  root.queryAll((node) => node.type === "Text").map((node) => node.children.join(""));

describe("LatestBacktestCard", () => {
  it("标题写跨度（last N months），副标题带版本号，右侧箭头；点整卡进报告", () => {
    const { root, onPress } = render(3);
    const all = texts(root);
    expect(all[0]).toContain("ETH · 4h · 2× · ");
    // <Plural> 在假 Lingui 下是原样的 ICU 串：183 天按月 = 6
    expect(all[0]).toContain("last # month");
    expect(all.some((line) => line.startsWith("v3 · run "))).toBe(true);
    expect(root.queryAll((node) => node.type === "Icon")[0]?.props.name).toBe("chevron-forward");
    const card = root.queryAll((node) => node.type === "Pressable")[0];
    act(() => (card?.props.onPress as () => void)());
    expect(onPress).toHaveBeenCalled();
  });

  it("版本找不到时只写 run <时间>", () => {
    const all = texts(render(null).root);
    expect(all.some((line) => line.startsWith("run "))).toBe(true);
  });
});
