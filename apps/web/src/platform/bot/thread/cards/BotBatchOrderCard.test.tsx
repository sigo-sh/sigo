// @vitest-environment jsdom
// 批量下单表格卡（SIGLA-2209）：按意图 + 逐笔报价渲染表格（宽）与竖排块（窄，container query 切；jsdom 不做布局，两份都在 DOM 里），
// 合计 notional + 「各笔独立成交」；整批批准 / 拒绝两键；回执逐笔（挂上 / 成交 / 被拒 + 原因 / 未知）。
import { describe, expect, it, vi } from "vitest";

import type {
  BatchOrderApprovalCard,
  BatchOrderReceiptCard,
  BatchOrderRow,
} from "@sigla/trade-execution";

import { fireEvent, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { BotBatchOrderApprovalCard, BotBatchOrderReceipt } from "./BotBatchOrderCard";

const QUOTE = (price: string, size: string, notionalUsd: string) => ({
  asOf: "2026-10-31T00:00:00.000Z",
  markPx: price,
  price,
  size,
  notionalUsd,
  adverseDeviationPct: "0.0000",
  leverage: 20,
  maxSize: null,
  tpTriggerPx: null,
  slTriggerPx: null,
});

const ROWS: BatchOrderRow[] = [
  {
    leg: {
      coin: "HYPE",
      label: "HYPE",
      side: "buy",
      size: "25",
      notionalUsd: null,
      orderType: "limit",
      limitPx: "38.5",
      tif: "Gtc",
      reduceOnly: false,
    },
    baseCoin: "HYPE",
    quote: QUOTE("38.5", "25", "962.50"),
    outcome: null,
  },
  {
    leg: {
      coin: "BTC",
      label: "BTC",
      side: "sell",
      size: "0.012",
      notionalUsd: null,
      orderType: "market",
      limitPx: null,
      tif: "Ioc",
      reduceOnly: true,
    },
    baseCoin: "BTC",
    quote: QUOTE("85000", "0.012", "1054.70"),
    outcome: null,
  },
];

const CARD: BatchOrderApprovalCard = {
  toolCallId: "call-1",
  approvalId: "a-1",
  intent: {
    venue: "hl",
    network: "testnet",
    account: "0xabc",
    action: "order",
    marketType: "perp",
    orders: ROWS.map((row) => row.leg),
  },
  rows: ROWS,
  totalNotionalUsd: "2017.20",
  deadline: "2026-10-31T00:05:00.000Z",
  auto: false,
  readThirdPartyText: false,
  taintSources: [],
  skillsInContext: [],
  executionTargets: ["computer"],
  confirmNotice: null,
  webhook: null,
  status: "pending",
  failure: null,
  tally: null,
};

describe("BotBatchOrderApprovalCard", () => {
  it("待确认：表格逐笔（币 / 方向 / 数量 + 名义 / 类型 / 限价 / TIF / reduce-only）+ 合计 + 来源行 + 只出整批拒绝（批准在手机，SIG-186）", () => {
    const onAnswer = vi.fn();
    render(
      <BotBatchOrderApprovalCard
        card={CARD}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={onAnswer}
      />,
    );
    expect(screen.getByText("Place these 2 orders?")).toBeTruthy();
    const table = screen.getByRole("table", { name: "Orders" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Coin", "Side", "Size", "Type", "Limit", "TIF", "Reduce only"]);
    const first = within(screen.getByTestId("batch-order-row-0"))
      .getAllByRole("cell")
      .map((cell) => cell.textContent);
    expect(first).toEqual(["HYPE", "Buy", "25 HYPE≈ $962.50", "Limit", "38.5", "GTC", "—"]);
    const second = within(screen.getByTestId("batch-order-row-1"))
      .getAllByRole("cell")
      .map((cell) => cell.textContent);
    expect(second).toEqual(["BTC", "Sell", "0.012 BTC≈ $1,054.70", "Market", "—", "IOC", "Yes"]);
    // 窄列竖排块（侧栏）：同一份数据一行串起来
    expect(screen.getByTestId("batch-order-block-1").textContent).toContain(
      "0.012 BTC · ≈ $1,054.70 · IOC · Reduce only",
    );
    expect(screen.getByTestId("batch-order-total").textContent).toBe("$2,017.20");
    expect(
      screen.getByText("Each order fills on its own, so some may go through while others don’t."),
    ).toBeTruthy();
    expect(screen.getByTestId("approval-source").textContent).toContain("Used its computer");

    // 资金写只认手机批准（ADR-0306 §7，SIG-186）：web 不出整批批准键，只能整批拒绝
    expect(screen.queryByTestId("batch-order-approve")).toBeNull();
    expect(screen.getByTestId("batch-order-confirm-on-phone").textContent).toBe(
      "Confirm on your phone",
    );
    fireEvent.click(screen.getByTestId("batch-order-reject"));
    expect(screen.getByTestId("batch-order-reject").textContent).toBe("Reject all");
    expect(onAnswer.mock.calls).toEqual([[false]]);
  });

  it("来源行含你的电脑（SIGLA-2258）：批量卡同样标 executionTargets 里的 desktop", () => {
    render(
      <BotBatchOrderApprovalCard
        card={{ ...CARD, executionTargets: ["computer", "desktop"] }}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByTestId("approval-source-desktop")).toBeTruthy();
    expect(screen.getByText("Read content from your computer")).toBeTruthy();
  });

  it("整批没发（重跑闸不过）：不出按钮，给整批原因", () => {
    render(
      <BotBatchOrderApprovalCard
        card={{ ...CARD, status: "failed", failure: "price_moved" }}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("batch-order-approve")).toBeNull();
    expect(screen.getByTestId("batch-order-status").textContent).toBe(
      "Not placed: the price moved beyond price protection",
    );
  });
});

describe("BotBatchOrderReceipt", () => {
  it("回执逐笔：标题计数 + Result 列（成交带均价 / 被拒带原因 / 未知提示先查 Orders）", () => {
    const receipt: BatchOrderReceiptCard = {
      approvalId: "a-1",
      intent: CARD.intent,
      rows: [
        { ...ROWS[0]!, outcome: { status: "rejected", failure: "post_only_would_match" } },
        { ...ROWS[1]!, outcome: { status: "filled", filledSize: "0.012", avgPx: "87891" } },
        { ...ROWS[0]!, outcome: { status: "unknown" } },
        { ...ROWS[0]!, outcome: { status: "resting" } },
      ],
      totalNotionalUsd: "2017.20",
      status: "sent",
      failure: null,
      tally: { sent: 4, placed: 2, rejected: 1, unknown: 1 },
    };
    render(<BotBatchOrderReceipt card={receipt} />);
    expect(screen.getByText("4 orders sent")).toBeTruthy();
    expect(screen.getByTestId("batch-order-meta").textContent).toBe(
      "2 went through · 1 rejected · 1 unknown",
    );
    const result = (index: number) =>
      within(screen.getByTestId(`batch-order-row-${index}`))
        .getAllByRole("cell")
        .at(-1)?.textContent;
    expect(result(0)).toBe("RejectedPost-only order would have matched immediately.");
    expect(result(1)).toBe("FilledAvg. price 87,891");
    expect(result(2)).toBe("UnknownNo reply for this one. Check Orders before trying again.");
    expect(result(3)).toBe("Resting");
  });
});
