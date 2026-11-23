// @vitest-environment jsdom
// 模拟部署确认卡（SIGLA-1880）：四个动作共用一张卡，按快照出问句与行；Confirm / Decline；结算后一句结论（没做成给原因）。
// 实盘（SIGLA-2056）同一张卡：标 Live；开实盘在电脑上只能拒绝、提示到手机上确认；停实盘出仓位怎么处理；所用回测样本偏少时提示
//（SIGLA-2271）。
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { type StrategyDeploymentCard } from "@sigla/agent-tooling";
import type { StrategyDeploymentApprovalCard } from "@sigla/bot";

import { fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { BotStrategyDeploymentCard } from "./BotStrategyDeploymentCard";

// 做成了的回执带去处（2026-11-23 策略稿裁决 #12）：路由换成最小替身，href 按 params 填进 to
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({
    to,
    params,
    children,
    ...rest
  }: {
    to: string;
    params: Record<string, string>;
    children: ReactNode;
  }) => {
    let href = to;
    for (const [key, value] of Object.entries(params)) href = href.replace("$" + key, value);
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  },
}));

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
const START: StrategyDeploymentCard = {
  ...PAUSE,
  action: "start",
  capital: "10000",
  maxDrawdownPct: null,
  deploymentId: null,
  status: null,
  equity: null,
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

function renderCard(value: StrategyDeploymentApprovalCard, onAnswer = vi.fn()) {
  render(
    <BotStrategyDeploymentCard
      approval={value}
      untrustedDomains={null}
      answering={null}
      error={null}
      onAnswer={onAnswer}
    />,
  );
  return onAnswer;
}

const row = (key: string) => screen.getByTestId(`strategy-deployment-row-${key}`).textContent;

describe("BotStrategyDeploymentCard", () => {
  it("启动：标题写动作、策略名作副行，摘要行同开模拟弹窗（版本 / Setup / 初始资金千分位），脚注说明不下真单；Confirm 回 approve", () => {
    const onAnswer = renderCard(approval(START));
    expect(screen.getByText("Start paper trading")).toBeTruthy();
    expect(screen.getByText("BTC RSI dip")).toBeTruthy();
    expect(row("version")).toBe("Versionv3");
    expect(row("market")).toBe("SetupBTC · 4h · 2x");
    expect(row("capital")).toBe("Initial capital10,000 USDC");
    expect(screen.queryByTestId("strategy-deployment-row-status")).toBeNull();
    // 稿 `web-bot-chat`（SIGLA-2189）：一句话
    expect(
      screen.getByText("Simulated funds on live prices. No real orders are placed."),
    ).toBeTruthy();
    fireEvent.click(screen.getByTestId("strategy-deployment-confirm"));
    expect(onAnswer).toHaveBeenCalledWith(true);
  });

  it("暂停：出状态、此刻权益与回撤上限，脚注说明持仓留着；Decline 回 decline", () => {
    const onAnswer = renderCard(approval(PAUSE));
    expect(screen.getByText("Pause the paper deployment of BTC RSI dip v3?")).toBeTruthy();
    expect(row("status")).toContain("Running");
    expect(row("equity")).toContain("5,123.4 USDC");
    expect(row("drawdown")).toBe("Drawdown cap25%");
    expect(screen.getByText(/exit orders stay open/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("strategy-deployment-decline"));
    expect(onAnswer).toHaveBeenCalledWith(false);
  });

  it("换版本：问句给出 v3 → v4；做成了出「Switched to v4」，不再有按钮", () => {
    renderCard(
      approval(
        { ...PAUSE, action: "switch_version", targetVersionNumber: 4 },
        { status: "done", outcome: { status: "done", scriptError: null } },
      ),
    );
    expect(screen.getByText("Switch BTC RSI dip from v3 to v4?")).toBeTruthy();
    expect(row("version")).toBe("Versionv3 → v4");
    expect(screen.getByTestId("strategy-deployment-status").textContent).toContain(
      "Switched to v4",
    );
    expect(screen.queryByTestId("strategy-deployment-confirm")).toBeNull();
  });

  it("没做成：脚本预热出错带出错码与行列", () => {
    renderCard(
      approval(START, {
        status: "rejected",
        outcome: {
          status: "rejected",
          failure: "script_failed",
          scriptError: { code: "runtime_error", line: 4, column: 7 },
        },
      }),
    );
    expect(screen.getByTestId("strategy-deployment-status").textContent).toContain(
      "runtime_error · line 4, column 7",
    );
  });

  it("停止没价：Not stopped 一句；读过第三方文本时标出来", () => {
    renderCard(
      approval(
        { ...PAUSE, action: "stop" },
        {
          readThirdPartyText: true,
          taintSources: [],
          skillsInContext: [],
          status: "rejected",
          outcome: { status: "rejected", failure: "no_price", scriptError: null },
        },
      ),
    );
    expect(screen.getByText(/Not stopped: there's no recent price/)).toBeTruthy();
    expect(screen.getByText("Read third-party text")).toBeTruthy();
  });

  it("开实盘：标题 Go live、标 Live；电脑上没有 Confirm，提示到手机上确认，仍可 Decline", () => {
    const onAnswer = renderCard(approval({ ...START, mode: "live", confirmOnPhone: true }));
    expect(screen.getByText("Go live")).toBeTruthy();
    expect(screen.getByTestId("strategy-deployment-live").textContent).toBe("Live");
    expect(row("capital")).toMatch(/^Initial capital/);
    expect(screen.getByText(/real funds/)).toBeTruthy();
    expect(screen.queryByTestId("strategy-deployment-confirm")).toBeNull();
    expect(screen.getByTestId("strategy-deployment-confirm-on-phone").textContent).toContain(
      "Confirm on your phone",
    );
    expect(screen.queryByTestId("strategy-deployment-small-backtest")).toBeNull();
    fireEvent.click(screen.getByTestId("strategy-deployment-decline"));
    expect(onAnswer).toHaveBeenCalledWith(false);
  });

  it("开实盘、所用回测样本偏少（SIGLA-2271）：出提示与天数、笔数（单复数各按各的）", () => {
    renderCard(
      approval({
        ...START,
        mode: "live",
        confirmOnPhone: true,
        smallBacktest: { days: 49, tradeCount: 1 },
      }),
    );
    const hint = screen.getByTestId("strategy-deployment-small-backtest").textContent;
    expect(hint).toContain("Small backtest sample");
    expect(hint).toContain(
      "This backtest only covers 49 days and 1 trade, so its results have limited value.",
    );
  });

  it("停实盘保留持仓：出仓位行与对应脚注，电脑上照常 Confirm", () => {
    const onAnswer = renderCard(
      approval({ ...PAUSE, action: "stop", mode: "live", position: "keep" }),
    );
    expect(screen.getByText("Stop the live deployment of BTC RSI dip v3?")).toBeTruthy();
    expect(row("position")).toContain("Keep open");
    expect(screen.getByText(/stay on your account for you to manage/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("strategy-deployment-confirm"));
    expect(onAnswer).toHaveBeenCalledWith(true);
  });

  it("停实盘没平干净：Not stopped 一句说明离场单还在", () => {
    renderCard(
      approval(
        { ...PAUSE, action: "stop", mode: "live", position: "close" },
        {
          status: "rejected",
          outcome: { status: "rejected", failure: "close_failed", scriptError: null },
        },
      ),
    );
    expect(screen.getByText(/Not stopped: the position wasn't fully closed/)).toBeTruthy();
  });
});

describe("做成了的回执去处", () => {
  it("暂停 / 停止 / 换版本带部署 id：去部署页", () => {
    renderCard(approval(PAUSE, { status: "done", outcome: { status: "done", scriptError: null } }));
    expect(screen.getByTestId("strategy-deployment-view-deployment").getAttribute("href")).toBe(
      `/en-US/strategies/${PAUSE.strategyId}/deployments/${PAUSE.deploymentId}`,
    );
  });

  it("开模拟不带新部署 id：去策略页", () => {
    renderCard(approval(START, { status: "done", outcome: { status: "done", scriptError: null } }));
    expect(screen.getByTestId("strategy-deployment-view-strategy").getAttribute("href")).toBe(
      `/en-US/strategies/${START.strategyId}`,
    );
  });
});
