// @vitest-environment jsdom
// 仓位止盈止损确认卡 / 回执行（SIGLA-1837）：按意图渲染 tp / trailing sl + 要替换的旧单，web 只出 Decline、批准在手机（SIG-186）；结算后逐腿结论。
import { describe, expect, it, vi } from "vitest";

import type { PositionTpslApprovalCard, PositionTpslReceiptCard } from "@sigla/trade-execution";

import { fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { BotPositionTpslApprovalCard, BotPositionTpslReceipt } from "./BotPositionTpslCard";

const CARD: PositionTpslApprovalCard = {
  toolCallId: "call-1",
  approvalId: "a-1",
  intent: {
    venue: "hl",
    network: "testnet",
    account: "0xabc",
    action: "position_tpsl",
    coin: "ETH",
    asset: 4,
    label: "ETH",
    side: "sell",
    tpTriggerPx: "2465.9",
    sl: { kind: "trailing", retracement: { kind: "pct", value: "2" }, activationPx: "2353.8" },
    replaces: [{ oid: 9, slot: "sl", orderType: "Stop Market", triggerPx: "2017" }],
  },
  preview: {
    asOf: "t",
    markPx: "2241.7",
    entryPx: "2240",
    positionSize: "0.0107",
    tpTriggerPx: "2465.9",
    slTriggerPx: null,
    activationPx: "2353.8",
  },
  positionSide: "long",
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
};

describe("BotPositionTpslApprovalCard", () => {
  it("待确认：多仓标题、tp + trailing 两行、列出要替换的旧单，web 只出拒绝、批准在手机（SIG-186）", () => {
    const onAnswer = vi.fn();
    render(
      <BotPositionTpslApprovalCard
        card={CARD}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={onAnswer}
      />,
    );
    expect(screen.getByText("Set TP/SL on your ETH long?")).toBeTruthy();
    expect(screen.getByTestId("tpsl-leg-tp").textContent).toContain("trigger 2,465.9");
    expect(screen.getByTestId("tpsl-leg-sl").textContent).toContain(
      "2% from the best price · starts at 2,353.8",
    );
    expect(screen.getByTestId("tpsl-replaces-9").textContent).toContain(
      "Replaces Stop Market · 2,017",
    );
    expect(screen.queryByTestId("tpsl-confirm")).toBeNull();
    expect(screen.getByTestId("tpsl-confirm-on-phone").textContent).toBe("Confirm on your phone");
    fireEvent.click(screen.getByTestId("tpsl-decline"));
    expect(onAnswer.mock.calls).toEqual([[false]]);
  });

  it("结算：逐腿结论，旧单保留时标 Kept", () => {
    render(
      <BotPositionTpslApprovalCard
        card={{
          ...CARD,
          status: "done",
          outcome: {
            status: "done",
            legs: [
              { slot: "tp", kind: "trigger", status: "placed", oid: 1, hlMessage: null },
              {
                slot: "sl",
                kind: "trailing",
                status: "rejected",
                oid: null,
                hlMessage: "Order has zero size.",
              },
            ],
            replaced: [{ oid: 9, status: "kept" }],
          },
        }}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(screen.getByTestId("tpsl-leg-tp-status").textContent).toBe("Set");
    expect(screen.getByTestId("tpsl-leg-sl-status").textContent).toBe(
      "Rejected: Order has zero size.",
    );
    expect(screen.getByTestId("tpsl-replaces-9").textContent).toContain("Kept");
  });
});

describe("BotPositionTpslReceipt", () => {
  it("几腿挂上 / 仓位没了", () => {
    const base: PositionTpslReceiptCard = {
      approvalId: "a-1",
      intent: CARD.intent,
      outcome: {
        status: "done",
        legs: [{ slot: "tp", kind: "trigger", status: "placed", oid: 1, hlMessage: null }],
        replaced: [],
      },
    };
    const { rerender } = render(<BotPositionTpslReceipt card={base} />);
    expect(screen.getByText("1 of 1 set")).toBeTruthy();
    rerender(
      <BotPositionTpslReceipt
        card={{
          ...base,
          outcome: { status: "rejected", failure: "no_position", legs: [], replaced: [] },
        }}
      />,
    );
    expect(screen.getByText("Not set: the position is closed.")).toBeTruthy();
  });
});
