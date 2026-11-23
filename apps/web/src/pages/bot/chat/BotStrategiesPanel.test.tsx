// @vitest-environment jsdom
// 检查栏的 Strategies 页签（SIGLA-2190，稿 `web-bot-chat` inspector = strategies）：实盘与模拟各自合计；每个策略一行，在跑的部署
// 逐个一小行（模式 / 状态 / 收益），没在跑的看最近一次回测；整行进策略页，See all 进按这个 Bot 筛过的策略列表。
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import type { StrategyListItem, StrategyListSummary } from "@sigla/strategy";

import { render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { BotStrategiesPanel } from "./BotStrategiesPanel";

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en" }),
  Link: ({
    to,
    params,
    search,
    children,
    ...props
  }: {
    to: string;
    params: { locale: string; scriptId?: string };
    search?: { bot: string };
    children: ReactNode;
  }) => (
    <a
      href={
        to.replace("$locale", params.locale).replace("$scriptId", params.scriptId ?? "") +
        (search === undefined ? "" : `?bot=${search.bot}`)
      }
      {...props}
    >
      {children}
    </a>
  ),
}));

const curve = [
  { time: 1, equity: "5000" },
  { time: 2, equity: "5115.5" },
];

const SCRIPTS = [
  {
    script: { id: "s1", name: "BTC trend rider" },
    performance: {
      live: { capital: "5000", returnPct: "2.31", netPnl: "115.5", todayPnl: "18.4", curve },
      paper: null,
    },
    activeRuns: [
      {
        deployment: { id: "d1", mode: "live", status: "running", pauseReason: null },
        returnPct: "2.31",
        netPnl: "115.5",
      },
      {
        deployment: { id: "d2", mode: "paper", status: "paused", pauseReason: "user" },
        returnPct: "-1.12",
        netPnl: "-112",
      },
    ],
    latestBacktest: null,
  },
  {
    script: { id: "s2", name: "ETH funding fade" },
    performance: { live: null, paper: null },
    activeRuns: [],
    latestBacktest: {
      outcome: { status: "failed", error: { code: "runtime_error", location: null } },
    },
  },
] as unknown as StrategyListItem[];

const SUMMARY = {
  live: { netPnl: "115.5", todayPnl: "18.4" },
  paper: { netPnl: "374", todayPnl: "22.6" },
} as unknown as StrategyListSummary;

describe("BotStrategiesPanel", () => {
  it("实盘与模拟各自合计（PnL + 今天），不相加", () => {
    render(<BotStrategiesPanel botId="b1" scripts={SCRIPTS} summary={SUMMARY} />);
    expect(screen.getByTestId("bot-strategies-total-live").textContent).toContain("+115.50");
    expect(screen.getByTestId("bot-strategies-total-live").textContent).toContain("+18.40");
    expect(screen.getByTestId("bot-strategies-total-paper").textContent).toContain("+374.00");
  });

  it("每个策略一行进策略页：在跑的部署逐个一小行，没在跑的看最近一次回测", () => {
    render(<BotStrategiesPanel botId="b1" scripts={SCRIPTS} summary={SUMMARY} />);

    expect(screen.getByTestId("bot-strategy-s1").getAttribute("href")).toBe("/en/strategies/s1");
    expect(screen.getByTestId("bot-strategy-run-d1").textContent).toMatch(
      /Live.*Running.*\+2\.31%/,
    );
    expect(screen.getByTestId("bot-strategy-run-d2").textContent).toMatch(/Paper.*Paused.*-1\.12%/);
    expect(screen.getByTestId("bot-strategy-s2").textContent).toContain(
      "Not running · Last backtest failed",
    );
    expect(screen.getByTestId("bot-strategies-all").getAttribute("href")).toBe(
      "/en/strategies?bot=b1",
    );
  });

  it("只有模拟在跑：只出 Paper 合计", () => {
    render(
      <BotStrategiesPanel
        botId="b1"
        scripts={SCRIPTS}
        summary={{ ...SUMMARY, live: null } as unknown as StrategyListSummary}
      />,
    );
    expect(screen.queryByTestId("bot-strategies-total-live")).toBeNull();
    expect(screen.getByTestId("bot-strategies-total-paper")).toBeTruthy();
  });
});
