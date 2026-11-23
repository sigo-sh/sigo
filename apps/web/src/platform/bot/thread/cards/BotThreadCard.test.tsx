// @vitest-environment jsdom
// 线程卡片 `kind → 组件`（SIGLA-1821）：hl.* 按 kind 渲染；本版不认识的 kind（含旧名研究 tool 的旧 kind）走兜底卡、不崩。
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { type StrategyBacktestCard } from "@sigla/agent-tooling";
import type { ComputerArtifactCard } from "@sigla/execution-target";
import type {
  HlAccountCard,
  HlCandlesCard,
  HlFillsCard,
  HlMarketCard,
  HlMarketsCard,
  HlOrdersCard,
  HlPerformanceCard,
  HlTradersCard,
} from "@sigla/trade-execution";

import { render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { BotThreadCard } from "./BotThreadCard";

// 市场卡点进交易页（Link）：路由上下文换成最小替身，只验 href 由 `tradeLink` 推出。
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({
    to,
    params,
    children,
    ...rest
  }: {
    to: string;
    params: {
      locale: string;
      userId?: string;
      address?: string;
      section?: string;
      _splat?: string;
    };
    children: ReactNode;
  }) => (
    <a
      href={to
        .replace("$locale", params.locale)
        .replace("$userId", params.userId ?? "")
        .replace("$address", params.address ?? "")
        .replace("$section", params.section ?? "")
        .replace(/\$$/, params._splat ?? "")}
      {...rest}
    >
      {children}
    </a>
  ),
}));

vi.mock("@/account", () => ({
  PublicUserAvatar: ({ avatar }: { avatar: { kind: string; url?: string } }) => (
    <img data-testid="public-user-avatar" src={avatar.url ?? "/avatars/default.png"} alt="" />
  ),
}));

const ACCOUNT: HlAccountCard = {
  kind: "hl.account",
  network: "testnet",
  equityUsd: "1234.56",
  unrealizedPnlUsd: "-3.20",
  withdrawableUsd: "225.00",
  positions: [{ coin: "BTC", side: "long", size: "0.1", unrealizedPnlUsd: null, roePct: null }],
};

describe("BotThreadCard", () => {
  it("hl.account：权益 / 可提照抄 tool 串，未实现盈亏带符号，testnet 带标签", () => {
    render(<BotThreadCard card={ACCOUNT} />);
    const card = screen.getByTestId("bot-card-hl.account:testnet");
    expect(card.textContent).toContain("Hyperliquid account");
    expect(card.textContent).toContain("Testnet");
    expect(card.textContent).toContain("Equity 1234.56 USD · Withdrawable 225.00 USD");
    expect(card.textContent).toContain("-3.20 USD");
  });

  it("hl.account 逐行仓位点进交易页；盈亏 / ROE 读不到时不显示数值", () => {
    render(
      <BotThreadCard
        card={{
          ...ACCOUNT,
          positions: [
            ...ACCOUNT.positions,
            { coin: "ETH", side: "short", size: "2", unrealizedPnlUsd: "12.5", roePct: "3.1000" },
          ],
        }}
      />,
    );
    const btc = screen.getByTestId("bot-card-hl.account-position:BTC");
    expect(btc.textContent).toBe("BTC · LongSize 0.1");
    expect(btc.getAttribute("href")).toBe("/en-US/trade/BTC");
    expect(screen.getByTestId("bot-card-hl.account-position:ETH").textContent).toContain(
      "+12.5 USD (3.1000%)",
    );
  });

  it("mainnet 不带 testnet 标签", () => {
    render(<BotThreadCard card={{ ...ACCOUNT, network: "mainnet" }} />);
    expect(screen.getByTestId("bot-card-hl.account:mainnet").textContent).not.toContain("Testnet");
  });

  it("历史线程里旧名研究 tool 的旧 kind 卡走兜底卡：人话名缺席时原样显示 tool 名，不崩", () => {
    render(
      <BotThreadCard card={{ kind: "unknown", cardKind: "position", tool: "retired_read" }} />,
    );
    expect(screen.getByTestId("bot-card-unknown:retired_read:position").textContent).toBe(
      "retired_readThis card can't be shown in this version of Sigla.",
    );
  });

  it("未知 kind 走兜底卡：只显示 tool 人话名 + 说明，不渲染任何字段", () => {
    render(
      <BotThreadCard card={{ kind: "unknown", cardKind: "pm.outcome", tool: "hl__get_account" }} />,
    );
    expect(screen.getByTestId("bot-card-unknown:hl__get_account:pm.outcome").textContent).toBe(
      "Account overviewThis card can't be shown in this version of Sigla.",
    );
  });
});

describe("BotThreadCard × 执行端标签（SIGLA-2244）", () => {
  const ARTIFACT: ComputerArtifactCard = {
    kind: "computer.artifact",
    artifactId: "art-1",
    name: "Funding",
    fileName: "funding.png",
    mime: "image/png",
    sizeBytes: 7,
    preview: false,
    executionTarget: { kind: "computer" },
  };

  it("云电脑卡在卡头标「在云电脑上」", () => {
    render(<BotThreadCard card={ARTIFACT} />);
    const label = screen.getByTestId("bot-card-execution-target");
    expect(label.textContent).toBe("On the cloud computer");
    expect(label.dataset["kind"]).toBe("computer");
  });

  it("桌面节点卡复用同一渲染位标「在 <电脑名> 上」", () => {
    render(
      <BotThreadCard
        card={{
          ...ARTIFACT,
          executionTarget: { kind: "desktop", nodeId: "node-1", name: "Studio Mac" },
        }}
      />,
    );
    expect(screen.getByTestId("bot-card-execution-target").textContent).toBe("On Studio Mac");
  });

  it("认不出的执行端（解码为 null）不标、不崩，卡片照常渲染", () => {
    render(<BotThreadCard card={{ ...ARTIFACT, executionTarget: null }} />);
    expect(screen.queryByTestId("bot-card-execution-target")).toBeNull();
    expect(screen.getByTestId("bot-artifact-art-1")).toBeTruthy();
  });
});

describe("BotThreadCard × core.settings（SIGLA-1934）", () => {
  it("标题是设置项名称 + 打开设置副标，点进对应设置分组 / Bot 设置页", () => {
    render(<BotThreadCard card={{ kind: "core.settings", target: "security" }} />);
    const security = screen.getByTestId("bot-card-core.settings:security");
    expect(security.textContent).toContain("Security & privacy");
    expect(security.textContent).toContain("Open in Settings");
    expect(security.getAttribute("href")).toBe("/en-US/settings/security");
  });

  it("bot.* 落 Bot 设置页本身", () => {
    render(<BotThreadCard card={{ kind: "core.settings", target: "bot.models" }} />);
    const models = screen.getByTestId("bot-card-core.settings:bot.models");
    expect(models.textContent).toContain("Models");
    expect(models.getAttribute("href")).toBe("/en-US/bot/settings");
  });
});

describe("BotThreadCard × hl.markets / hl.market（SIGLA-1822）", () => {
  const MARKETS: HlMarketsCard = {
    kind: "hl.markets",
    network: "testnet",
    marketType: "spot",
    markets: [
      { coin: "@107", base: "HYPE", quote: "USDC", markPx: "40.5", change24hPct: "3.8462" },
      { coin: "@200", base: null, quote: null, markPx: "1", change24hPct: null },
    ],
  };

  it("hl.markets：逐行 BASE/QUOTE（清洗不过退回 coin）+ 照抄价格 / 涨跌，spot / testnet 带标签，点进交易页", () => {
    render(<BotThreadCard card={MARKETS} />);
    const first = screen.getByTestId("bot-card-hl.markets-row:@107");
    expect(first.textContent).toContain("HYPE/USDC");
    expect(first.textContent).toContain("Spot");
    expect(first.textContent).toContain("Testnet");
    expect(first.textContent).toContain("40.5");
    expect(first.textContent).toContain("+3.8462%");
    expect(first.getAttribute("href")).toBe("/en-US/trade/@107");
    expect(screen.getByTestId("bot-card-hl.markets-row:@200").textContent).toContain("@200");
  });

  it("hl.market：perp 显示 mark · funding · spread，mainnet 无标签", () => {
    const market: HlMarketCard = {
      kind: "hl.market",
      network: "mainnet",
      marketType: "perp",
      coin: "BTC",
      base: null,
      quote: null,
      markPx: "81726",
      change24hPct: "-0.5722",
      fundingHourlyPct: "-0.0443",
      spreadPct: "0.0012",
    };
    render(<BotThreadCard card={market} />);
    const card = screen.getByTestId("bot-card-hl.market:mainnet:perp:BTC");
    expect(card.textContent).toContain("BTC");
    expect(card.textContent).toContain("81726 · Funding -0.0443% · Spread 0.0012%");
    expect(card.textContent).toContain("-0.5722%");
    expect(card.textContent).not.toContain("Testnet");
    expect(card.textContent).not.toContain("Spot");
  });
});

describe("BotThreadCard × hl.orders / hl.fills（SIGLA-1823）", () => {
  const ORDERS: HlOrdersCard = {
    kind: "hl.orders",
    network: "testnet",
    status: "open",
    orders: [
      {
        marketType: "spot",
        coin: "@107",
        base: "HYPE",
        quote: "USDC",
        oid: 4214,
        side: "buy",
        orderType: "Limit",
        size: "2",
        px: "38",
        status: "open",
      },
      {
        marketType: "perp",
        coin: "ETH",
        base: null,
        quote: null,
        oid: 4100,
        side: "sell",
        orderType: "Stop Market",
        size: "0.1",
        px: "48000",
        status: "canceled",
      },
    ],
    totalOrders: 5,
    twaps: [
      {
        marketType: "perp",
        coin: "BTC",
        base: null,
        quote: null,
        twapId: 70,
        side: "buy",
        size: "0.01",
        executedSize: "0.002",
        minutes: 30,
      },
    ],
  };

  it("hl.orders：TWAP 进度 + 逐单 方向 · 类型 · 量 @ 价，非 open 状态照抄 HL 原值，余下笔数提示，点进交易页", () => {
    render(<BotThreadCard card={ORDERS} />);
    const twap = screen.getByTestId("bot-card-hl.orders-twap:70");
    expect(twap.textContent).toContain("BTC · TWAP · Buy");
    expect(twap.textContent).toContain("0.002 / 0.01 · 30m");
    expect(twap.getAttribute("href")).toBe("/en-US/trade/BTC");
    const spot = screen.getByTestId("bot-card-hl.orders-row:4214");
    expect(spot.textContent).toContain("HYPE/USDC · Buy · Limit");
    expect(spot.textContent).toContain("Spot");
    expect(spot.textContent).toContain("2 @ 38");
    expect(spot.textContent).not.toContain("open");
    expect(spot.getAttribute("href")).toBe("/en-US/trade/@107");
    expect(screen.getByTestId("bot-card-hl.orders-row:4100").textContent).toContain(
      "0.1 @ 48000 · canceled",
    );
    expect(screen.getByText("3 more")).toBeTruthy();
  });

  it("hl.orders：没有挂单也没有 TWAP 不出空卡", () => {
    const { container } = render(
      <BotThreadCard card={{ ...ORDERS, orders: [], twaps: [], totalOrders: 0 }} />,
    );
    expect(container.textContent).toBe("");
  });

  it("hl.fills：perp 行成交额 + 带符号净盈亏，spot 行以 quote 计价", () => {
    const fills: HlFillsCard = {
      kind: "hl.fills",
      network: "mainnet",
      days: 7,
      perp: [{ coin: "BTC", fills: 4, volumeUsd: "1772.21", netPnlUsd: "9.27" }],
      spot: [{ coin: "@107", base: "HYPE", quote: "USDC", fills: 2, volume: "60.10" }],
      perpNetPnlUsd: "9.27",
    };
    render(<BotThreadCard card={fills} />);
    const perp = screen.getByTestId("bot-card-hl.fills-perp:BTC");
    expect(perp.textContent).toContain("Volume 1772.21 USD");
    expect(perp.textContent).toContain("+9.27 USD");
    expect(perp.textContent).not.toContain("Testnet");
    const spot = screen.getByTestId("bot-card-hl.fills-spot:@107");
    expect(spot.textContent).toContain("HYPE/USDC");
    expect(spot.textContent).toContain("Volume 60.10 USDC");
  });
});

describe("BotThreadCard × hl.candles / hl.performance（SIGLA-1824）", () => {
  const CANDLES: HlCandlesCard = {
    kind: "hl.candles",
    network: "testnet",
    marketType: "spot",
    coin: "@107",
    base: "HYPE",
    quote: "USDC",
    interval: "1h",
    closes: ["40.1", "40.8", "40.5"],
    periodChangePct: "1.0000",
    periodHighPx: "40.8",
    periodLowPx: "39.9",
  };

  it("hl.candles：BASE/QUOTE · 周期、高低照抄、区间涨跌带符号、画走势线，spot / testnet 带标签，点进交易页", () => {
    const { container } = render(<BotThreadCard card={CANDLES} />);
    const card = screen.getByTestId("bot-card-hl.candles:testnet:spot:@107:1h");
    expect(card.textContent).toContain("HYPE/USDC · 1h");
    expect(card.textContent).toContain("Spot");
    expect(card.textContent).toContain("Testnet");
    expect(card.textContent).toContain("High 40.8 · Low 39.9");
    expect(card.textContent).toContain("+1.0000%");
    expect(card.getAttribute("href")).toBe("/en-US/trade/@107");
    expect(container.querySelectorAll("polyline")).toHaveLength(1);
  });

  it("hl.candles：不足两根收盘价不画线，无 K 线时不显示涨跌", () => {
    const { container } = render(
      <BotThreadCard
        card={{
          ...CANDLES,
          closes: [],
          periodChangePct: null,
          periodHighPx: null,
          periodLowPx: null,
        }}
      />,
    );
    expect(container.querySelector("polyline")).toBeNull();
    expect(container.textContent).not.toContain("%");
  });

  it("hl.performance：区间标签 + 价值 / 回撤 / 成交额照抄，盈亏带符号与百分比，点进 Portfolio", () => {
    const performance: HlPerformanceCard = {
      kind: "hl.performance",
      network: "mainnet",
      range: "week",
      accountValueUsd: "100.25",
      pnlUsd: "-5.25",
      pnlChangePct: "-6.5625",
      maxDrawdownPct: "4.0000",
      volumeUsd: "900.00",
    };
    render(<BotThreadCard card={performance} />);
    const card = screen.getByTestId("bot-card-hl.performance:mainnet:week");
    expect(card.textContent).toContain("Portfolio performance · 7D");
    expect(card.textContent).toContain(
      "Value 100.25 USD · Max drawdown 4.0000% · Volume 900.00 USD",
    );
    expect(card.textContent).toContain("-5.25 USD (-6.5625%)");
    expect(card.textContent).not.toContain("Testnet");
    expect(card.getAttribute("href")).toBe("/en-US/portfolio");
  });

  it("hl.performance：allTime 盈亏百分比不可算时只显示 USD", () => {
    render(
      <BotThreadCard
        card={{
          kind: "hl.performance",
          network: "testnet",
          range: "allTime",
          accountValueUsd: "100.25",
          pnlUsd: "5.25",
          pnlChangePct: null,
          maxDrawdownPct: "0.0000",
          volumeUsd: "1200.00",
        }}
      />,
    );
    const card = screen.getByTestId("bot-card-hl.performance:testnet:allTime");
    expect(card.textContent).toContain("All-time");
    expect(card.textContent).toContain("Testnet");
    expect(card.textContent).toContain("+5.25 USD");
    expect(card.textContent).not.toContain("(");
  });
});

describe("BotThreadCard × strategy.backtest（SIGLA-1876）", () => {
  const BACKTEST: StrategyBacktestCard = {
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
    tradeCount: 18,
    buyAndHoldReturnPct: "-9.1000",
    liquidations: 0,
    equity: ["10000", "10420.5", "9800", "11240"],
    error: null,
  };
  const TEST_ID = "bot-card-strategy.backtest:11111111-1111-4111-8111-111111111111";

  // 2026-11-18 策略 UI 评审第 4 批：标题 = 市场 · 区间，副行 = 策略名 · 版本；4 个数（同策略摘要抽屉），两位小数
  it("完成：市场 · 区间、策略名 · vN、收益 / 回撤 / 胜率 / 笔数带符号两位小数，画权益迷你线，不可点", () => {
    const { container } = render(<BotThreadCard card={BACKTEST} />);
    const card = screen.getByTestId(TEST_ID);
    expect(card.textContent).toContain("BTC · 4h · 2x · Last 10 months");
    expect(card.textContent).toContain("BTC RSI dip · v3");
    expect(card.textContent).toContain("Return+12.40%");
    expect(card.textContent).toContain("Max drawdown8.20%");
    expect(card.textContent).toContain("Win rate55.00%");
    expect(card.textContent).toContain("Trades18");
    expect(card.textContent).not.toContain("Buy & hold");
    expect(card.textContent).not.toContain("Truncated");
    expect(card.textContent).not.toContain("Liquidated");
    expect(card.tagName).not.toBe("A");
    expect(container.querySelectorAll("polyline")).toHaveLength(1);
  });

  it("数据不够、被截断时注明；被强平过时标出次数", () => {
    render(
      <BotThreadCard card={{ ...BACKTEST, truncated: true, liquidations: 2, tradeCount: 1 }} />,
    );
    const card = screen.getByTestId(TEST_ID);
    expect(card.textContent).toContain("Truncated");
    expect(card.textContent).toContain("Liquidated 2×");
    expect(card.textContent).toContain("Trades1");
  });

  it("失败：写人话带行号、不露错误码，不显示指标、不画线", () => {
    const { container } = render(
      <BotThreadCard
        card={{
          ...BACKTEST,
          status: "failed",
          totalReturnPct: null,
          maxDrawdownPct: null,
          winRatePct: null,
          tradeCount: null,
          buyAndHoldReturnPct: null,
          liquidations: null,
          equity: [],
          error: { code: "runtime_error", line: 4, column: 7 },
        }}
      />,
    );
    const card = screen.getByTestId(TEST_ID);
    expect(card.textContent).toContain("Backtest failed");
    expect(card.textContent).toContain("Script error, line 4");
    expect(card.textContent).not.toContain("runtime_error");
    expect(card.textContent).not.toContain("Return");
    expect(container.querySelector("polyline")).toBeNull();
  });

  it("失败但与源码无关（无行列）：只写原因", () => {
    render(
      <BotThreadCard
        card={{
          ...BACKTEST,
          status: "failed",
          equity: [],
          error: { code: "no_data", line: null, column: null },
        }}
      />,
    );
    const card = screen.getByTestId(TEST_ID);
    expect(card.textContent).toContain("No market data");
    expect(card.textContent).not.toContain("no_data");
    expect(card.textContent).not.toContain("line");
  });
});

describe("BotThreadCard × hl.traders（SIGLA-2109）", () => {
  const TRADERS: HlTradersCard = {
    kind: "hl.traders",
    network: "testnet",
    window: "week",
    metric: "pnl",
    rows: [
      {
        rank: 1,
        address: "0x" + "11".repeat(20),
        leaderboardName: "Whale Fund",
        user: {
          userId: "user-1",
          username: "leo",
          displayName: "Leo",
          avatar: { kind: "preset", id: "default" },
        },
        pnlUsd: "1840000.00",
        roiPct: "0.0920",
        volumeUsd: "45000000.00",
        accountValueUsd: "20000000.00",
      },
      {
        rank: 2,
        address: "0x" + "22".repeat(20),
        leaderboardName: null,
        user: null,
        pnlUsd: "-71233.00",
        roiPct: "-0.0410",
        volumeUsd: "1200000.00",
        accountValueUsd: "1800000.00",
      },
    ],
  };

  it("标题带窗口 + 指标，逐行排名 / 身份 / PnL / ROI；身份行进个人主页、匿名行进交易员页，底部进 Leaderboard", () => {
    render(<BotThreadCard card={TRADERS} />);
    const card = screen.getByTestId(
      `bot-card-hl.traders:testnet:week:pnl:${"0x" + "11".repeat(20)},${"0x" + "22".repeat(20)}`,
    );
    expect(card.textContent).toContain("Top traders");
    expect(card.textContent).toContain("7D PnL");
    expect(card.textContent).toContain("Leo");
    expect(card.textContent).toContain("@leo · 0x1111…1111");
    expect(card.textContent).toContain("Not on Sigla");
    expect(card.textContent).toContain("$1,840,000.00");
    expect(card.textContent).toContain("9.20%");
    expect(screen.getByTestId("public-user-avatar")).toBeTruthy();

    const identityRow = screen.getByTestId(`bot-card-hl.traders-row:${TRADERS.rows[0]!.address}`);
    expect(identityRow.getAttribute("href")).toBe("/en-US/users/user-1");
    const anonymousRow = screen.getByTestId(`bot-card-hl.traders-row:${TRADERS.rows[1]!.address}`);
    expect(anonymousRow.getAttribute("href")).toBe(`/en-US/traders/${TRADERS.rows[1]!.address}`);
    expect(anonymousRow.getAttribute("target")).toBeNull();
    expect(screen.getByTestId("bot-card-hl.traders-all").getAttribute("href")).toBe(
      "/en-US/leaderboard",
    );
  });
});
