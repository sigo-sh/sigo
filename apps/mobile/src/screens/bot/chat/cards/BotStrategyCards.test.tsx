// 对话里的回测卡（SIGLA-2189，稿 `mobile-bot-chat` thread = strategy）：对话屏挂了策略卡 sheet 宿主时，卡下两个按钮——Full report
// 进这次回测的报告、Paper trade 拉起启动模拟弹层；点卡片主体打开策略摘要弹层。失败的回测只给 Full report。没有宿主（模板示例）时
// 卡片照旧不可点、没有按钮。
import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type StrategyBacktestCard } from "@sigla/agent-tooling";

import { BotStrategyBacktestCardConnected } from "./BotStrategyCards";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  sheets: null as null | {
    openSummary: ReturnType<typeof vi.fn>;
    paperTrade: ReturnType<typeof vi.fn>;
    openReport: ReturnType<typeof vi.fn>;
  },
}));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("../useStrategyCardSheets", () => ({ useStrategyCardSheets: () => mocks.sheets }));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ long: "long", short: "short", text3: "text3" }),
}));
vi.mock("../../../../ui", () => ({
  Button: (props: Record<string, unknown>) => createElement("Button", props),
  Icon: "Icon",
  SignedText: ({ text }: { text: string }) => createElement("Text", null, text),
  Sparkline: "Sparkline",
  Stat: "Stat",
  toneClass: (tone: string) => `text-${tone}`,
}));
vi.mock("../../../strategies/DetailSections", () => ({
  LastSpan: ({ range }: { range: { from: number; to: number } }) =>
    `last ${String(Math.round((range.to - range.from) / 86_400_000))} days`,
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

const CARD: StrategyBacktestCard = {
  kind: "strategy.backtest",
  backtestId: "bt1",
  strategyId: "s1",
  strategyName: "ETH RSI dip",
  versionNumber: 1,
  coin: "ETH",
  interval: "4h",
  leverage: 2,
  from: "2026-05-09T00:00:00.000Z",
  to: "2026-11-09T00:00:00.000Z",
  truncated: false,
  status: "completed",
  totalReturnPct: "9.8400",
  maxDrawdownPct: "6.1200",
  winRatePct: "61.5400",
  tradeCount: 13,
  buyAndHoldReturnPct: "-14.2000",
  liquidations: 0,
  equity: ["10000", "10984"],
  error: null,
};

const FAILED: StrategyBacktestCard = {
  ...CARD,
  status: "failed",
  totalReturnPct: null,
  maxDrawdownPct: null,
  winRatePct: null,
  tradeCount: null,
  buyAndHoldReturnPct: null,
  liquidations: null,
  equity: [],
  error: { code: "runtime_error", line: 4, column: 7 },
};

function render(card: StrategyBacktestCard = CARD): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text", "Button"] });
  act(() => renderer.render(<BotStrategyBacktestCardConnected card={card} />));
  return renderer.container;
}

const button = (root: TestInstance, label: string) =>
  root.queryAll((node) => node.type === "Button" && node.props.children === label);
const summaryPressable = (root: TestInstance) =>
  root.queryAll(
    (node) =>
      node.type === "Pressable" &&
      node.props.accessibilityLabel === "ETH RSI dip v1 backtest: open the strategy summary",
  );

beforeEach(() => {
  mocks.sheets = { openSummary: vi.fn(), paperTrade: vi.fn(), openReport: vi.fn() };
});

describe("BotStrategyBacktestCardConnected（mobile）", () => {
  it("Full report 进这次回测的报告；Paper trade 带上这次回测拉起启动模拟", () => {
    const root = render();
    act(() => (button(root, "Full report")[0]?.props.onPress as () => void)());
    expect(mocks.sheets?.openReport).toHaveBeenCalledWith("bt1", "ETH RSI dip");
    act(() => (button(root, "Paper trade")[0]?.props.onPress as () => void)());
    expect(mocks.sheets?.paperTrade).toHaveBeenCalledWith({
      scriptId: "s1",
      scriptName: "ETH RSI dip",
      backtestId: "bt1",
    });
  });

  it("点卡片主体打开策略摘要弹层", () => {
    const root = render();
    const [body] = summaryPressable(root);
    act(() => (body?.props.onPress as () => void)());
    expect(mocks.sheets?.openSummary).toHaveBeenCalledWith({
      scriptId: "s1",
      scriptName: "ETH RSI dip",
    });
  });

  it("Paper trade 是主按钮（accent），Full report 次", () => {
    const root = render();
    expect(button(root, "Paper trade")[0]?.props.variant).toBe("primary");
    expect(button(root, "Full report")[0]?.props.variant).toBe("secondary");
  });

  it("失败的回测只给 Full report", () => {
    const root = render(FAILED);
    expect(button(root, "Full report")).toHaveLength(1);
    expect(button(root, "Paper trade")).toHaveLength(0);
  });

  it("没有宿主（模板示例）：没有按钮，卡片不可点", () => {
    mocks.sheets = null;
    const root = render();
    expect(button(root, "Full report")).toHaveLength(0);
    expect(summaryPressable(root)).toHaveLength(0);
  });
});

/** 卡片里全部 Text 宿主的文字（嵌套 Text 拼成一串），按 Text 用 " | " 连接。 */
function textOf(root: TestInstance): string {
  const collect = (child: TestInstance | string): string =>
    typeof child === "string" ? child : child.children.map(collect).join("");
  return root
    .queryAll((node) => node.type === "Text")
    .map(collect)
    .join(" | ");
}

// SIG-198：4 个数下面一行前 70% / 后 30% 的收益，过拟合提示照抄 tool 结果的两个标记
const SPLIT: NonNullable<StrategyBacktestCard["sampleComparison"]> = {
  splitAt: "2026-09-25T00:00:00.000Z",
  inSample: {
    totalReturnPct: "14.0000",
    maxDrawdownPct: "6.1000",
    winRatePct: "60.0000",
    payoffRatio: "1.4000",
    tradeCount: 10,
  },
  outOfSample: {
    totalReturnPct: "-1.5000",
    maxDrawdownPct: "4.0000",
    winRatePct: null,
    payoffRatio: null,
    tradeCount: 3,
  },
  parameterCount: 4,
  warnings: { outOfSampleDegradation: true, tooManyParameters: true },
};

describe("回测卡的两段对比（mobile，SIG-198）", () => {
  it("前 70% / 后 30% 收益带符号，两条提示都出", () => {
    const text = textOf(render({ ...CARD, sampleComparison: SPLIT }));
    expect(text).toContain("Earlier 70% +14.00%");
    expect(text).toContain("Latest 30% -1.50%");
    expect(text).toContain("Weaker in the latest 30% · Few trades for its parameters");
  });

  it("没有提示时只出两段收益；旧卡没有两段对比时整行不出", () => {
    const quiet = { outOfSampleDegradation: false, tooManyParameters: false };
    const text = textOf(render({ ...CARD, sampleComparison: { ...SPLIT, warnings: quiet } }));
    expect(text).toContain("Earlier 70%");
    expect(text).not.toContain("Weaker");
    expect(textOf(render({ ...CARD, sampleComparison: null }))).not.toContain("Earlier 70%");
  });
});
