// 模拟部署确认卡（SIGLA-1880）：四个动作共用一张卡，按快照出问句与行，确认 / 拒绝两键；结算后一句结论（没做成给原因）。
// 实盘（SIGLA-2056）同一张卡：标 Live；开实盘只能在手机上批准，这里照常给确认键；所用回测样本偏少时提示（SIGLA-2271）。
import { act } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { type StrategyDeploymentCard } from "@sigla/agent-tooling";
import type { StrategyDeploymentApprovalCard } from "@sigla/bot";

import { BotStrategyDeploymentCard } from "./BotStrategyDeploymentCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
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
  // `<Plural>` 被 macro 展开成 `<Trans>`，复数值落在 `values` 里：替身按 one / other 两档展开，天数与笔数才断言得到
  const Trans = ({
    message,
    id,
    values,
  }: {
    message?: string;
    id?: string;
    values?: Record<string, number>;
  }) =>
    (message ?? id ?? "").replace(
      /\{(\w+), plural, one \{([^}]*)\} other \{([^}]*)\}\}/g,
      (_match, key: string, one: string, other: string) => {
        const count = values?.[key];
        return (count === 1 ? one : other).replace("#", String(count));
      },
    );
  return { Trans, useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }) };
});
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888", long: "#0f0", warning: "#fa0" }),
}));
// 开实盘卡点 Confirm 先拉起确认 sheet（2026-11-23 裁决）：sheet 本体替成占位，`present` 的结果由用例指定
const sheetOutcome = vi.hoisted(() => ({ status: "confirmed" as "confirmed" | "cancelled" }));
const present = vi.hoisted(() => vi.fn());
vi.mock("../../../../ui", () => ({
  Callout: "Callout",
  Icon: "Ionicons",
  Button: "Button",
  FieldError: "FieldError",
  Tag: "Tag",
  toneClass: (tone: string) => `text-${tone}`,
  useSheet: () => ({
    present: async () => {
      present();
      return sheetOutcome.status === "confirmed"
        ? { status: "confirmed", value: true }
        : { status: "cancelled" };
    },
    confirm: vi.fn(),
    cancel: vi.fn(),
  }),
}));
vi.mock("./GoLiveConfirmSheet", () => ({ GoLiveConfirmSheet: "GoLiveConfirmSheet" }));
// 做成了的回执带去处（2026-11-23 裁决 #12）：路由替身只记 push 的目标
const push = vi.hoisted(() => vi.fn());
vi.mock("expo-router", () => ({ useRouter: () => ({ push }) }));

const PAUSE: StrategyDeploymentCard = {
  kind: "strategy.deployment",
  action: "pause",
  strategyId: "22222222-2222-4222-8222-222222222222",
  strategyName: "BTC RSI dip",
  versionNumber: 3,
  targetVersionNumber: null,
  coin: "BTC",
  interval: "4h",
  leverage: 2,
  capital: "5000",
  maxDrawdownPct: "25",
  deploymentId: "77777777-7777-4777-8777-777777777777",
  status: "running",
  equity: "5123.4",
  mode: "paper",
  position: null,
  confirmOnPhone: false,
  smallBacktest: null,
};

function approval(
  card: StrategyDeploymentCard,
  extra: Partial<StrategyDeploymentApprovalCard> = {},
): StrategyDeploymentApprovalCard {
  return {
    toolCallId: "call-1",
    approvalId: "a-1",
    card,
    readThirdPartyText: false,
    taintSources: [],
    skillsInContext: [],
    status: "pending",
    outcome: null,
    ...extra,
  };
}

function flatten(element: TestInstance | string): string {
  if (typeof element === "string") return element;
  return element.children.map(flatten).join("");
}
const texts = (renderer: Root) =>
  renderer.container.queryAll((element) => element.type === "Text").map(flatten);
const buttons = (renderer: Root) =>
  renderer.container.queryAll((element) => element.type === "Button");

const byTestID = (renderer: Root, testID: string) =>
  renderer.container.queryAll(
    (element) => (element.props as { testID?: string }).testID === testID,
  );

async function render(value: StrategyDeploymentApprovalCard, onAnswer = vi.fn()) {
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <BotStrategyDeploymentCard
        approval={value}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={onAnswer}
      />,
    ),
  );
  return renderer;
}

describe("BotStrategyDeploymentCard", () => {
  it("暂停待确认：问句、Setup / 初始资金 / 回撤上限 / 状态 / 权益，确认键回 approve", async () => {
    const onAnswer = vi.fn();
    const renderer = await render(approval(PAUSE), onAnswer);
    const all = texts(renderer);
    expect(all).toContain("Pause the paper deployment of BTC RSI dip v3?");
    expect(all).toContain("BTC · 4h · 2×");
    expect(all).toContain("5,000 USDC");
    expect(all).toContain("25%");
    expect(all).toContain("Running");
    expect(all).toContain("5,123.4 USDC");
    const confirm = buttons(renderer).find(
      (element) =>
        (element.props as { testID?: string }).testID === "bot-strategy-deployment-call-1-confirm",
    );
    (confirm!.props as { onPress: () => void }).onPress();
    expect(onAnswer).toHaveBeenCalledWith(true);
    await act(async () => renderer.unmount());
  });

  it("启动做成了：一句结论、不再有按钮；启动卡不出状态与权益行", async () => {
    const renderer = await render(
      approval(
        { ...PAUSE, action: "start", deploymentId: null, status: null, equity: null },
        { status: "done", outcome: { status: "done", scriptError: null } },
      ),
    );
    const all = texts(renderer);
    // 开的那一步标题只写动作，策略与版本进摘要行（2026-11-18 策略 UI 评审第 4 批）
    expect(all).toContain("Start paper trading");
    expect(all).toContain("BTC RSI dip");
    expect(all).toContain("v3");
    expect(all).toContain("Paper deployment started");
    expect(all).not.toContain("Running");
    expect(buttons(renderer)).toHaveLength(0);
    // 开模拟的回执不带新部署 id：去策略页
    const [view] = byTestID(renderer, "bot-strategy-deployment-call-1-view");
    expect(flatten(view!)).toBe("View strategy ›");
    push.mockClear();
    (view!.props as { onPress: () => void }).onPress();
    expect(push).toHaveBeenCalledWith({ pathname: "/strategy", params: { id: PAUSE.strategyId } });
    await act(async () => renderer.unmount());
  });

  it("暂停做成了：回执带 View deployment，去部署页", async () => {
    const renderer = await render(
      approval(PAUSE, { status: "done", outcome: { status: "done", scriptError: null } }),
    );
    const [view] = byTestID(renderer, "bot-strategy-deployment-call-1-view");
    expect(flatten(view!)).toBe("View deployment ›");
    push.mockClear();
    (view!.props as { onPress: () => void }).onPress();
    expect(push).toHaveBeenCalledWith({
      pathname: "/strategy-deployment",
      params: { id: PAUSE.deploymentId },
    });
    await act(async () => renderer.unmount());
  });

  it("换版本没做成（脚本预热出错）：问句 v3 → v4，原因带出错码与行列", async () => {
    const renderer = await render(
      approval(
        { ...PAUSE, action: "switch_version", targetVersionNumber: 4 },
        {
          status: "rejected",
          outcome: {
            status: "rejected",
            failure: "script_failed",
            scriptError: { code: "runtime_error", line: 4, column: 7 },
          },
        },
      ),
    );
    const all = texts(renderer);
    expect(all).toContain("Switch BTC RSI dip from v3 to v4?");
    expect(all).toContain(
      "Not done: the script failed on recent candles (runtime_error · line 4, column 7).",
    );
    await act(async () => renderer.unmount());
  });

  it("开实盘：标题 Go live、标 Live、资金写 Initial capital；确认键先拉起确认 sheet，勾完才批准", async () => {
    const onAnswer = vi.fn();
    const renderer = await render(
      approval({
        ...PAUSE,
        action: "start",
        deploymentId: null,
        status: null,
        equity: null,
        mode: "live",
        confirmOnPhone: true,
      }),
      onAnswer,
    );
    const all = texts(renderer);
    expect(all).toContain("Go live");
    expect(all).toContain("Initial capital");
    expect(all).not.toContain("Simulated capital");
    expect(
      renderer.container.queryAll(
        (element) =>
          (element.props as { testID?: string }).testID === "bot-strategy-deployment-call-1-live",
      ),
    ).toHaveLength(1);
    const confirm = buttons(renderer).find(
      (element) =>
        (element.props as { testID?: string }).testID === "bot-strategy-deployment-call-1-confirm",
    );
    const sheet = renderer.container.queryAll((element) => element.type === "GoLiveConfirmSheet");
    expect(sheet).toHaveLength(1);
    expect((sheet[0]!.props as { needsSampleAck: boolean }).needsSampleAck).toBe(false);
    present.mockClear();
    sheetOutcome.status = "cancelled";
    await act(async () => (confirm!.props as { onPress: () => void }).onPress());
    expect(present).toHaveBeenCalledTimes(1);
    expect(onAnswer).not.toHaveBeenCalled();
    sheetOutcome.status = "confirmed";
    await act(async () => (confirm!.props as { onPress: () => void }).onPress());
    expect(onAnswer).toHaveBeenCalledWith(true);
    expect(byTestID(renderer, "bot-strategy-deployment-call-1-small-backtest")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("开实盘、所用回测样本偏少（SIGLA-2271）：出提示与天数、笔数（单复数各按各的），照常给确认键", async () => {
    const renderer = await render(
      approval({
        ...PAUSE,
        action: "start",
        deploymentId: null,
        status: null,
        equity: null,
        mode: "live",
        confirmOnPhone: true,
        smallBacktest: { days: 1, tradeCount: 6 },
      }),
    );
    const [hint] = byTestID(renderer, "bot-strategy-deployment-call-1-small-backtest");
    expect(hint).toBeDefined();
    expect((hint!.props as { title?: string }).title).toBe("Small backtest sample");
    expect(flatten(hint!)).toBe(
      "This backtest only covers 1 day and 6 trades, so its results have limited value.",
    );
    expect(buttons(renderer)).toHaveLength(2);
    const [sheet] = renderer.container.queryAll((element) => element.type === "GoLiveConfirmSheet");
    expect((sheet!.props as { needsSampleAck: boolean }).needsSampleAck).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("停实盘平仓：出仓位行；撤单没撤掉时 Not stopped 一句", async () => {
    const renderer = await render(
      approval(
        { ...PAUSE, action: "stop", mode: "live", position: "close" },
        {
          status: "rejected",
          outcome: { status: "rejected", failure: "cancel_failed", scriptError: null },
        },
      ),
    );
    const all = texts(renderer);
    expect(all).toContain("Stop the live deployment of BTC RSI dip v3?");
    expect(all).toContain("Close at market");
    expect(all).toContain("Not stopped: some entry orders couldn't be cancelled.");
    await act(async () => renderer.unmount());
  });
});
