// @vitest-environment jsdom
// 改单确认卡 / 回执行（SIGLA-1837）：逐笔「原值 → 新值」，web 只出 Decline、批准在手机（SIG-186）；结算后逐笔结论（被拒且原单已撤要点明）。
import { describe, expect, it, vi } from "vitest";

import type { ModifyApprovalCard, ModifyReceiptCard } from "@sigla/trade-execution";

import { fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { BotModifyApprovalCard, BotModifyReceipt } from "./BotModifyCard";

const TARGET: ModifyApprovalCard["rows"][number]["target"] = {
  oid: 11,
  marketType: "perp",
  coin: "ETH",
  asset: 4,
  label: "ETH",
  side: "buy",
  orderType: "Limit",
  kind: "limit",
  tpsl: null,
  isMarket: false,
  reduceOnly: false,
  isPositionTpsl: false,
  cloid: null,
  from: { limitPx: "1789.3", size: "0.0112", triggerPx: null },
  to: { limitPx: "1744.5", size: null, triggerPx: null },
};

const CARD: ModifyApprovalCard = {
  toolCallId: "call-1",
  approvalId: "a-1",
  intent: {
    venue: "hl",
    network: "testnet",
    account: "0xabc",
    action: "modify",
    targets: [TARGET],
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
  rows: [
    {
      oid: 11,
      label: "ETH",
      direction: "long",
      target: TARGET,
      changes: [{ field: "limitPx", from: "1789.3", to: "1744.5" }],
      outcome: null,
    },
  ],
};

describe("BotModifyApprovalCard", () => {
  it("待确认：列出原值 → 新值，web 只出拒绝、批准在手机（SIG-186）", () => {
    const onAnswer = vi.fn();
    render(
      <BotModifyApprovalCard
        card={CARD}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={onAnswer}
      />,
    );
    expect(screen.getByText("Modify 1 order?")).toBeTruthy();
    expect(screen.getByTestId("modify-row-11").textContent).toContain("1,789.3 → 1,744.5");
    expect(screen.queryByTestId("modify-confirm")).toBeNull();
    expect(screen.getByTestId("modify-confirm-on-phone").textContent).toBe("Confirm on your phone");
    fireEvent.click(screen.getByTestId("modify-decline"));
    expect(onAnswer.mock.calls).toEqual([[false]]);
  });

  it("结算：被拒且原单已撤单独说明", () => {
    render(
      <BotModifyApprovalCard
        card={{
          ...CARD,
          status: "done",
          outcome: { status: "done", targets: [] },
          rows: [
            {
              ...CARD.rows[0]!,
              outcome: {
                oid: 11,
                status: "rejected_cancelled",
                newOid: null,
                hlMessage: null,
                hlStatus: "canceled",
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
    expect(screen.getByTestId("modify-row-11-status").textContent).toBe(
      "Rejected. Hyperliquid had already cancelled the original order.",
    );
    expect(screen.queryByTestId("modify-confirm")).toBeNull();
  });
});

describe("BotModifyReceipt", () => {
  it("几笔里改成几笔 / 价格动了", () => {
    const base: ModifyReceiptCard = {
      approvalId: "a-1",
      intent: CARD.intent,
      outcome: { status: "done", targets: [] },
      total: 2,
      modified: 1,
    };
    const { rerender } = render(<BotModifyReceipt card={base} />);
    expect(screen.getByText("1 of 2 modified")).toBeTruthy();
    rerender(
      <BotModifyReceipt
        card={{ ...base, outcome: { status: "rejected", failure: "price_moved", targets: [] } }}
      />,
    );
    expect(screen.getByText("Not changed: the price moved. Ask again.")).toBeTruthy();
  });
});
