// @vitest-environment jsdom
// 下单确认卡 / 回执行（SIGLA-1832）：按意图 + 报价快照渲染，web 只出 Decline、批准在手机（SIG-186）；结算后按结论出状态行。
import { describe, expect, it, vi } from "vitest";

import type { OrderApprovalCard, OrderReceiptCard } from "@sigla/trade-execution";

import { fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { BotOrderApprovalCard, BotOrderReceipt } from "./BotOrderCard";

const INTENT: OrderApprovalCard["intent"] = {
  venue: "hl",
  network: "testnet",
  account: "0xabc",
  action: "order",
  marketType: "perp",
  coin: "BTC",
  label: "BTC",
  side: "buy",
  size: null,
  notionalUsd: "300",
  orderType: "market",
  limitPx: null,
  tif: "Ioc",
  reduceOnly: false,
  tpTriggerPx: null,
  slTriggerPx: null,
  closeFraction: null,
};

const CARD: OrderApprovalCard = {
  toolCallId: "call-1",
  approvalId: "a-1",
  intent: INTENT,
  preview: {
    asOf: "2026-10-31T00:00:00.000Z",
    markPx: "81726",
    price: "84177",
    size: "0.00367",
    notionalUsd: "299.93",
    adverseDeviationPct: "2.9990",
    leverage: 10,
    maxSize: "0.01226",
    tpTriggerPx: null,
    slTriggerPx: null,
  },
  deadline: "2026-10-31T00:05:00.000Z",
  auto: false,
  readThirdPartyText: false,
  taintSources: [],
  skillsInContext: [],
  executionTargets: [],
  confirmNotice: null,
  webhook: null,
  outcome: null,
  status: "pending",
  closePercent: null,
  closes: null,
};

describe("BotOrderApprovalCard", () => {
  it("平仓卡（SIGLA-1836）：标题 / 方向 / 平仓比例 / 确认键换成平仓口径", () => {
    render(
      <BotOrderApprovalCard
        card={{
          ...CARD,
          intent: {
            ...INTENT,
            side: "sell",
            notionalUsd: null,
            reduceOnly: true,
            closeFraction: "0.5",
          },
          closePercent: "50",
          closes: "long",
        }}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByText("Close this position?")).toBeTruthy();
    expect(screen.getByText("Close long")).toBeTruthy();
    expect(screen.getByTestId("order-close-share").textContent).toBe("50%");
    expect(screen.getByTestId("order-confirm-on-phone").textContent).toBe("Confirm on your phone");
  });

  it("闸内自动执行（SIGLA-1833）：标题换成自动下单、不出确认 / 拒绝键，直接显示结论", () => {
    render(
      <BotOrderApprovalCard
        card={{
          ...CARD,
          auto: true,
          deadline: null,
          status: "filled",
          outcome: { status: "filled", filledSize: "0.00367", avgPx: "84177" },
        }}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByText("Placed within your auto-trading limits")).toBeTruthy();
    expect(screen.queryByTestId("order-confirm")).toBeNull();
    expect(screen.getByTestId("order-status").textContent).toContain("Filled");
  });

  it("底线拒单（kill switch）给出可操作的一句话", () => {
    render(
      <BotOrderApprovalCard
        card={{
          ...CARD,
          auto: true,
          deadline: null,
          status: "rejected",
          outcome: { status: "rejected", failure: "kill_switch" },
        }}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByTestId("order-status").textContent).toContain(
      "bot trading is stopped. Resume it from your phone.",
    );
  });

  it("上下文读过第三方文本（tainted_context，SIGLA-1834）→ 卡上标「读过第三方文本」；没读过不标", () => {
    const { unmount } = render(
      <BotOrderApprovalCard
        card={{ ...CARD, readThirdPartyText: true }}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByText("Read third-party text")).toBeTruthy();
    unmount();
    render(
      <BotOrderApprovalCard
        card={CARD}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.queryByText("Read third-party text")).toBeNull();
  });

  it("污染来源（ADR-0292 §1）：资金写卡列「本次读过：…」，取代域名行", () => {
    render(
      <BotOrderApprovalCard
        card={{
          ...CARD,
          readThirdPartyText: true,
          taintSources: [
            { kind: "web", ref: "coindesk.com" },
            { kind: "venue_text", connector: "hl", ref: "hl__get_markets" },
          ],
        }}
        untrustedDomains={["blockworks.co"]}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByTestId("approval-source-taint").textContent).toBe(
      "Read in this run: Web · coindesk.com; Market text · Hyperliquid · hl__get_markets",
    );
    expect(screen.queryByText("blockworks.co")).toBeNull();
  });

  it("用过云电脑（SIGLA-2208）：来源块一行一个来源，与第三方文本行并列", () => {
    render(
      <BotOrderApprovalCard
        card={{ ...CARD, executionTargets: ["computer"], readThirdPartyText: true }}
        untrustedDomains={["blockworks.co"]}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByText("Used its computer")).toBeTruthy();
    expect(screen.getByText("Values may come from script output. Check each one.")).toBeTruthy();
    expect(screen.getByText("Read third-party text")).toBeTruthy();
    expect(screen.getByText("blockworks.co")).toBeTruthy();
  });

  it("用过你的电脑（SIGLA-2258）：来源块标 executionTargets 里的 desktop", () => {
    render(
      <BotOrderApprovalCard
        card={{ ...CARD, executionTargets: ["desktop"] }}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByTestId("approval-source-desktop")).toBeTruthy();
    expect(screen.getByText("Read content from your computer")).toBeTruthy();
    expect(screen.getByText("Values may come from your computer. Check each one.")).toBeTruthy();
  });

  it("webhook 来件唤起（SIGLA-2445）：卡头标外部来件 + Routine 名 + 来件时刻，列信号快照与没过的校验", () => {
    render(
      <BotOrderApprovalCard
        card={{
          ...CARD,
          webhook: {
            routineName: "TV alert",
            receivedAt: "2026-10-31T00:09:48.000Z",
            secondsBeforeCard: 12,
            ticker: "BINANCE:ETHUSDT.P",
            action: "sell",
            price: "50000",
            deviationPct: "48.51",
            failedChecks: [
              "webhook_action_mismatch",
              "webhook_ticker_mismatch",
              "webhook_price_deviation",
            ],
          },
        }}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByText("Triggered by an external webhook · TV alert")).toBeTruthy();
    expect(screen.getByTestId("approval-webhook-received").textContent).toMatch(
      /12s before this card/,
    );
    expect(screen.getByTestId("approval-webhook-signal").textContent).toBe(
      "Signal: SELL BINANCE:ETHUSDT.P @ 50000",
    );
    expect(screen.getByText("The order’s direction doesn’t match the signal.")).toBeTruthy();
    expect(screen.getByText("The market doesn’t match the signal’s ticker.")).toBeTruthy();
    expect(screen.getByText("The signal price is 48.51% away from the mark price.")).toBeTruthy();
  });

  it("不是 webhook 来件唤起：没有卡头", () => {
    render(
      <BotOrderApprovalCard
        card={CARD}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("approval-webhook")).toBeNull();
  });

  it("Routine 转人审（SIGLA-1835）：授权未开 / 预算用完在待确认卡上说明", () => {
    const { unmount } = render(
      <BotOrderApprovalCard
        card={{ ...CARD, confirmNotice: "delegation_inactive" }}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(
      screen.getByText("Bot trading is off. Turn it on on your phone, then confirm."),
    ).toBeTruthy();
    unmount();
    render(
      <BotOrderApprovalCard
        card={{ ...CARD, confirmNotice: "budget_exhausted" }}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByText("This routine used up its auto-trading budget.")).toBeTruthy();
  });

  it("Telegram 入口（SIG-80）：待确认卡说明要在手机确认", () => {
    render(
      <BotOrderApprovalCard
        card={{ ...CARD, confirmNotice: "channel_entry" }}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByText("Started from Telegram, so confirm this on your phone.")).toBeTruthy();
  });

  it("自定义端点（SIGLA-1997）：待确认卡说明每笔都要确认", () => {
    render(
      <BotOrderApprovalCard
        card={{ ...CARD, confirmNotice: "custom_endpoint" }}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(
      screen.getByText(
        "A custom endpoint model replied in this chat, so every order here needs your confirmation.",
      ),
    ).toBeTruthy();
  });

  it("待确认：方向 / 市场 / 数量 / 保护价 / 金额，确认与拒绝各回一次答复", () => {
    const onAnswer = vi.fn();
    render(
      <BotOrderApprovalCard
        card={CARD}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={onAnswer}
      />,
    );
    expect(screen.getByText("Place this order?")).toBeTruthy();
    expect(screen.getByText("Long")).toBeTruthy();
    expect(screen.getByTestId("order-market").textContent).toBe("BTC");
    expect(screen.getByTestId("order-size").textContent).toBe("0.00367 BTC");
    expect(screen.getByTestId("order-price").textContent).toBe("Market · protected at 84,177");
    expect(screen.getByTestId("order-value").textContent).toBe("$299.93");
    // 资金写只认手机批准（ADR-0306 §7，SIG-186）：web 不出批准键、只给「在手机上确认」，拒绝照旧
    expect(screen.queryByTestId("order-confirm")).toBeNull();
    expect(screen.getByTestId("order-confirm-on-phone").textContent).toBe("Confirm on your phone");
    fireEvent.click(screen.getByTestId("order-decline"));
    expect(onAnswer.mock.calls).toEqual([[false]]);
  });

  it("结算后：不出按钮，按结论出状态行（价格保护挡下）", () => {
    render(
      <BotOrderApprovalCard
        card={{
          ...CARD,
          status: "rejected",
          outcome: { status: "rejected", failure: "price_protection" },
        }}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("order-confirm")).toBeNull();
    expect(screen.getByTestId("order-status").textContent).toContain(
      "Not placed: the price moved beyond price protection",
    );
  });
});

describe("BotOrderReceipt", () => {
  it("挂单回执：Order · Long BTC · $300 + 挂单中", () => {
    const card: OrderReceiptCard = {
      approvalId: "a-1",
      intent: INTENT,
      outcome: { status: "resting" },
      closePercent: null,
      closes: null,
    };
    render(<BotOrderReceipt card={card} />);
    const receipt = screen.getByTestId("bot-approval-receipt-a-1").textContent ?? "";
    expect(receipt).toContain("Order · Long BTC · $300");
    expect(receipt).toContain("Order placed and resting on the book");
  });
});
