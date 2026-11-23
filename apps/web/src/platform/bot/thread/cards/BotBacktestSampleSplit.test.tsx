// @vitest-environment jsdom
// 回测卡的两段对比（SIG-198）：4 个数下面一行前 70% / 后 30% 的收益，过拟合提示照抄 tool 结果的两个标记；旧卡没有时整行不出。
import { describe, expect, it } from "vitest";

import { type StrategyBacktestCard } from "@sigla/agent-tooling";

import { render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { BotStrategyBacktestCard } from "./BotStrategyCards";

const CARD: StrategyBacktestCard = {
  kind: "strategy.backtest",
  backtestId: "11111111-1111-4111-8111-111111111111",
  strategyId: "22222222-2222-4222-8222-222222222222",
  strategyName: "BTC RSI dip",
  versionNumber: 3,
  coin: "BTC",
  interval: "4h",
  leverage: 2,
  from: "2025-01-01T00:00:00.000Z",
  to: "2025-11-01T00:00:00.000Z",
  truncated: false,
  status: "completed",
  totalReturnPct: "12.4000",
  maxDrawdownPct: "8.2000",
  winRatePct: "55.0000",
  tradeCount: 15,
  buyAndHoldReturnPct: "-9.1000",
  liquidations: 0,
  equity: ["10000", "10420.5", "9800", "11240"],
  error: null,
};
const TEST_ID = "bot-card-strategy.backtest:11111111-1111-4111-8111-111111111111";

const SPLIT: NonNullable<StrategyBacktestCard["sampleComparison"]> = {
  splitAt: "2025-08-01T00:00:00.000Z",
  inSample: {
    totalReturnPct: "14.0000",
    maxDrawdownPct: "6.1000",
    winRatePct: "60.0000",
    payoffRatio: "1.4000",
    tradeCount: 12,
  },
  outOfSample: {
    totalReturnPct: "-1.5000",
    maxDrawdownPct: "4.0000",
    winRatePct: "33.3333",
    payoffRatio: null,
    tradeCount: 3,
  },
  parameterCount: 4,
  warnings: { outOfSampleDegradation: true, tooManyParameters: true },
};

describe("回测卡的两段对比（web，SIG-198）", () => {
  it("前 70% / 后 30% 收益带符号，两条提示都出", () => {
    render(<BotStrategyBacktestCard card={{ ...CARD, sampleComparison: SPLIT }} />);
    const card = screen.getByTestId(TEST_ID);
    expect(card.textContent).toContain("Earlier 70% +14.00%");
    expect(card.textContent).toContain("Latest 30% -1.50%");
    expect(card.textContent).toContain("Weaker in the latest 30% · Few trades for its parameters");
  });

  it("没有提示时只出两段收益；旧卡没有两段对比时整行不出", () => {
    const quiet = { outOfSampleDegradation: false, tooManyParameters: false };
    const { rerender } = render(
      <BotStrategyBacktestCard
        card={{ ...CARD, sampleComparison: { ...SPLIT, warnings: quiet } }}
      />,
    );
    expect(screen.getByTestId(TEST_ID).textContent).toContain("Earlier 70%");
    expect(screen.getByTestId(TEST_ID).textContent).not.toContain("Weaker");
    rerender(<BotStrategyBacktestCard card={{ ...CARD, sampleComparison: null }} />);
    expect(screen.getByTestId(TEST_ID).textContent).not.toContain("Earlier 70%");
  });
});
