// 私信分享卡片（SIGLA-2145）：五种卡都渲染快照时间与实时入口；已下架策略不给实时入口。
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { render } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import type { DmCard as DmCardModel } from "@sigla/social";

import { DmCard } from "./DmCard";

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({
    children,
    to,
    params,
    ...rest
  }: {
    children: ReactNode;
    to: string;
    params?: Record<string, unknown>;
  } & Record<string, unknown>) => (
    <a href={to} data-params={JSON.stringify(params)} {...rest}>
      {children}
    </a>
  ),
}));

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

const SNAPSHOT = "2026-11-09T10:00:00.000Z";
const PUBLISHED = "01KS1G1A0000000000000000BX";

function view(card: DmCardModel) {
  return render(
    <I18nProvider i18n={i18n}>
      <DmCard card={card} />
    </I18nProvider>,
  );
}

describe("DmCard", () => {
  it("仓位卡：方向 / 杠杆 / ROE / 入场 / 标记 + 快照声明", () => {
    const { getByTestId, getByText } = view({
      kind: "position",
      ref: "BTC",
      payload: {
        kind: "position",
        snapshotAt: SNAPSHOT,
        coin: "BTC",
        displayName: "BTC-USD",
        isLong: true,
        leverage: 5,
        roePct: "5.1",
        entryPrice: "60000",
        markPrice: "63060",
      },
    });
    expect(getByTestId("dm-card").getAttribute("data-card-kind")).toBe("position");
    expect(getByText("BTC-USD")).toBeTruthy();
    expect(getByText("Long")).toBeTruthy();
    expect(getByText("+5.1%")).toBeTruthy();
    expect(getByTestId("dm-card-live").getAttribute("href")).toBe("/$locale/trade/$");
    expect(getByTestId("dm-card-live").getAttribute("data-params")).toContain('"_splat":"BTC"');
    expect(getByText("Snapshot, not live data.")).toBeTruthy();
  });

  it("订单卡：名义价值由 calculator 算（size × price）", () => {
    const { getByText } = view({
      kind: "order",
      ref: "42",
      payload: {
        kind: "order",
        snapshotAt: SNAPSHOT,
        coin: "ETH",
        displayName: "ETH-USD",
        isBuy: true,
        directionLabel: "Long",
        orderType: "Limit",
        size: "2",
        originalSize: "2",
        price: "2500",
        triggerPrice: null,
        isTrigger: false,
        isTrailingStop: false,
        reduceOnly: false,
        closesEntirePosition: false,
      },
    });
    expect(getByText("5,000.00 USDC")).toBeTruthy();
  });

  it("市场卡：标记 / 预言机 / 涨跌 / 资金费 / 成交额 / OI", () => {
    const { getByText } = view({
      kind: "market",
      ref: "BTC",
      payload: {
        kind: "market",
        snapshotAt: SNAPSHOT,
        coin: "BTC",
        displayName: "BTC-USD",
        markPrice: "63060",
        oraclePrice: "63000",
        change24hPct: "2.1",
        volume24hUsd: "1200000",
        openInterestUsd: "900000",
        fundingRatePct: "0.001",
      },
    });
    expect(getByText("63,060.00")).toBeTruthy();
    expect(getByText("+2.10%")).toBeTruthy();
    expect(getByText("$1,200,000.00")).toBeTruthy();
  });

  it("Bot Run 卡：bot / run / 状态 / 总 token / 估算花费", () => {
    const { getByText } = view({
      kind: "bot_run",
      ref: "run_1",
      payload: {
        kind: "bot_run",
        snapshotAt: SNAPSHOT,
        botId: "bot_1",
        botName: "Trend bot",
        runId: "run_1",
        title: "Chat",
        status: "completed",
        model: "deepseek-v3",
        startedAt: "2026-11-09T09:59:00.000Z",
        inputTokens: 1200,
        outputTokens: 340,
        costUsd: "0.012",
      },
    });
    expect(getByText("Trend bot")).toBeTruthy();
    expect(getByText("1,540")).toBeTruthy();
    expect(getByText("0.0120 USD")).toBeTruthy();
  });

  it("策略卡：已发布快照 + 回测摘要；已下架不给实时入口", () => {
    const published = view({
      kind: "strategy",
      ref: PUBLISHED,
      payload: {
        kind: "strategy",
        snapshotAt: SNAPSHOT,
        publishedId: PUBLISHED,
        publishedAt: "2026-11-01T00:00:00.000Z",
        title: "EMA trend BTC 4h",
        summary: null,
        authorName: "alice",
        versionNumber: 3,
        backtestReturnPct: "12.5",
        backtestMaxDrawdownPct: "-4.2",
        backtestTrades: 41,
        unpublished: false,
      },
    });
    expect(published.getByText("EMA trend BTC 4h")).toBeTruthy();
    expect(published.getByText("+12.50%")).toBeTruthy();
    expect(published.getByTestId("dm-card-live")).toBeTruthy();
    published.unmount();

    const unpublished = view({
      kind: "strategy",
      ref: PUBLISHED,
      payload: {
        kind: "strategy",
        snapshotAt: SNAPSHOT,
        publishedId: PUBLISHED,
        publishedAt: "2026-11-01T00:00:00.000Z",
        title: "EMA trend BTC 4h",
        summary: null,
        authorName: "alice",
        versionNumber: 3,
        backtestReturnPct: null,
        backtestMaxDrawdownPct: null,
        backtestTrades: null,
        unpublished: true,
      },
    });
    expect(unpublished.getByText("Unpublished")).toBeTruthy();
    expect(unpublished.queryByTestId("dm-card-live")).toBeNull();
  });
});
