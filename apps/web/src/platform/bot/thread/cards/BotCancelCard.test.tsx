// @vitest-environment jsdom
// 撤单确认卡 / 回执行（SIGLA-1836）：按 oid / twapId 快照 + 预览行渲染，web 只出 Decline、批准在手机（SIG-186）；结算后逐笔出结论。
import { describe, expect, it, vi } from "vitest";

import type { CancelApprovalCard, CancelReceiptCard } from "@sigla/trade-execution";

import { fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { BotCancelApprovalCard, BotCancelReceipt } from "./BotCancelCard";

const INTENT: CancelApprovalCard["intent"] = {
  venue: "hl",
  network: "testnet",
  account: "0xabc",
  action: "cancel",
  selection: "all",
  coinFilter: null,
  targets: [
    { kind: "order", marketType: "perp", coin: "BTC", asset: 0, oid: 11 },
    { kind: "twap", marketType: "perp", coin: "BTC", asset: 0, twapId: 7 },
  ],
};

const ROWS: CancelApprovalCard["rows"] = [
  {
    kind: "order",
    id: 11,
    label: "BTC",
    detail: {
      kind: "order",
      id: 11,
      marketType: "perp",
      label: "BTC",
      side: "buy",
      orderType: "Limit",
      limitPx: "90000",
      triggerPx: null,
      size: "0.001",
      reduceOnly: false,
    },
    outcome: null,
    partialFillSize: null,
  },
  {
    kind: "twap",
    id: 7,
    label: "BTC",
    detail: {
      kind: "twap",
      id: 7,
      marketType: "perp",
      label: "BTC",
      side: "sell",
      orderType: null,
      limitPx: null,
      triggerPx: null,
      size: "0.01",
      reduceOnly: false,
    },
    outcome: null,
    partialFillSize: null,
  },
];

const CARD: CancelApprovalCard = {
  toolCallId: "call-1",
  approvalId: "a-1",
  intent: INTENT,
  preview: null,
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
  rows: ROWS,
};

describe("BotCancelApprovalCard", () => {
  it("待确认：all 快照逐行列单，web 只出拒绝、批准在手机（SIG-186）", () => {
    const onAnswer = vi.fn();
    render(
      <BotCancelApprovalCard
        card={CARD}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={onAnswer}
      />,
    );
    expect(screen.getByText("Cancel all 2 open orders?")).toBeTruthy();
    expect(screen.getByTestId("cancel-row-11").textContent).toContain("Long Limit 0.001 @ 90,000");
    expect(screen.getByTestId("cancel-row-7").textContent).toContain("Short TWAP 0.01");
    expect(screen.queryByTestId("cancel-confirm")).toBeNull();
    expect(screen.getByTestId("cancel-confirm-on-phone").textContent).toBe("Confirm on your phone");
    fireEvent.click(screen.getByTestId("cancel-decline"));
    expect(onAnswer.mock.calls).toEqual([[false]]);
  });

  it("结算后逐笔区分：撤前部分成交 / 已成交", () => {
    render(
      <BotCancelApprovalCard
        card={{
          ...CARD,
          status: "done",
          outcome: { status: "done", targets: [] },
          rows: [
            {
              ...ROWS[0]!,
              outcome: {
                kind: "order",
                id: 11,
                status: "cancelled",
                filledSize: "0.0004",
                hlStatus: "canceled",
              },
              partialFillSize: "0.0004",
            },
            {
              ...ROWS[1]!,
              outcome: {
                kind: "twap",
                id: 7,
                status: "filled",
                filledSize: "0.01",
                hlStatus: "finished",
              },
            },
          ],
        }}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("cancel-confirm")).toBeNull();
    expect(screen.getByTestId("cancel-row-11-status").textContent).toBe(
      "Cancelled after 0.0004 filled",
    );
    expect(screen.getByTestId("cancel-row-7-status").textContent).toBe("Already filled");
  });
});

describe("BotCancelReceipt", () => {
  it("Cancel · 2 orders + 撤掉几笔", () => {
    const card: CancelReceiptCard = {
      approvalId: "a-1",
      intent: INTENT,
      outcome: { status: "done", targets: [] },
      total: 2,
      cancelled: 1,
    };
    render(<BotCancelReceipt card={card} />);
    const text = screen.getByTestId("bot-approval-receipt-a-1").textContent ?? "";
    expect(text).toContain("Cancel · 2 orders");
    expect(text).toContain("1 of 2 cancelled");
  });
});
