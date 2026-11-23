// @vitest-environment jsdom
// TWAP / 逐仓保证金 / 杠杆确认卡与回执行（SIGLA-1838）：一张卡按 kind 出行；web 只出 Decline、批准在手机（SIG-186）；结算后一句结论。
import { describe, expect, it, vi } from "vitest";

import type { SingleActionWriteCard, SingleActionWriteOutcome } from "@sigla/trade-execution";

import { fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import {
  BotSingleActionWriteApprovalCard,
  BotSingleActionWriteReceipt,
} from "./BotSingleActionWriteCard";

const BASE = {
  toolCallId: "call-1",
  approvalId: "a-1",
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
} as const;
const INTENT = {
  venue: "hl",
  network: "testnet",
  account: "0xabc",
  coin: "ETH",
  asset: 4,
  label: "ETH",
} as const;

const TWAP: SingleActionWriteCard = {
  ...BASE,
  kind: "twap",
  intent: {
    ...INTENT,
    action: "twap",
    marketType: "perp",
    side: "buy",
    size: null,
    notionalUsd: "1500",
    minutes: 30,
    randomize: true,
    reduceOnly: false,
  },
  preview: {
    asOf: "t",
    markPx: "2240",
    size: "0.6696",
    notionalUsd: "1499.90",
    suborders: 61,
    suborderSize: "0.0109",
    leverage: 20,
  },
};
const MARGIN: SingleActionWriteCard = {
  ...BASE,
  kind: "isolated_margin",
  intent: {
    ...INTENT,
    action: "isolated_margin",
    positionSide: "long",
    amountUsd: "-3",
    targetLeverage: null,
  },
  preview: {
    asOf: "t",
    markPx: "2240.8",
    positionSize: "0.0268",
    positionValueUsd: "60.05",
    amountUsd: "-3.00",
    marginUsd: "16.98",
    newMarginUsd: "13.98",
    liquidationPx: "1639.88",
    newLiquidationPx: "1754.1",
    newLiquidationDistancePct: "21.7198",
    effectiveLeverage: "3.54",
    newEffectiveLeverage: "4.30",
  },
};
const LEVERAGE: SingleActionWriteCard = {
  ...BASE,
  kind: "leverage",
  intent: { ...INTENT, action: "leverage", leverage: 10, marginMode: "isolated" },
  preview: {
    asOf: "t",
    markPx: "2240",
    maxLeverage: 25,
    currentLeverage: 5,
    currentMarginMode: "isolated",
    positionSize: null,
  },
};

const card = (value: SingleActionWriteCard, onAnswer = vi.fn()) =>
  render(
    <BotSingleActionWriteApprovalCard
      card={value}
      untrustedDomains={null}
      answering={null}
      error={null}
      onAnswer={onAnswer}
    />,
  );

const DONE: SingleActionWriteOutcome = {
  status: "done",
  twapId: 19797,
  marginUsd: null,
  liquidationPx: null,
  leverage: null,
  marginMode: null,
};

describe("BotSingleActionWriteApprovalCard", () => {
  it("TWAP：总额 / 时长 / 子单 / 选项，脚注说明 kill switch 后照跑；web 只出拒绝、批准在手机（SIG-186）", () => {
    const onAnswer = vi.fn();
    card(TWAP, onAnswer);
    expect(screen.getByText("Start a TWAP to buy 0.6696 ETH?")).toBeTruthy();
    expect(screen.getByTestId("single-write-row-total").textContent).toContain(
      "0.6696 · ≈ $1,499.90",
    );
    expect(screen.getByTestId("single-write-row-time").textContent).toContain("30 min");
    expect(screen.getByTestId("single-write-row-suborders").textContent).toContain("~61 × 0.0109");
    expect(screen.getByTestId("single-write-row-options").textContent).toContain("Randomize");
    expect(screen.getByText(/even if you stop bot trading/)).toBeTruthy();
    expect(screen.queryByTestId("single-write-confirm")).toBeNull();
    expect(screen.getByTestId("single-write-confirm-on-phone").textContent).toBe(
      "Confirm on your phone",
    );
    fireEvent.click(screen.getByTestId("single-write-decline"));
    expect(onAnswer.mock.calls).toEqual([[false]]);
  });

  it("逐仓保证金：减保证金标题、保证金 / 强平价（含距离）/ 实际杠杆前后对照", () => {
    card(MARGIN);
    expect(screen.getByText("Remove $3.00 from your ETH isolated margin?")).toBeTruthy();
    expect(screen.getByTestId("single-write-row-margin").textContent).toContain("$16.98 → $13.98");
    expect(screen.getByTestId("single-write-row-liq").textContent).toContain(
      "1,639.88 → 1,754.1 (21.7198%)",
    );
    expect(screen.getByTestId("single-write-row-leverage").textContent).toContain("3.54x → 4.30x");
  });

  it("杠杆：新 / 现 / 上限，脚注提示也影响手动单；结算后一句结论", () => {
    card({
      ...LEVERAGE,
      status: "rejected",
      outcome: { ...DONE, status: "rejected", failure: "insufficient_margin", twapId: null },
    });
    expect(screen.getByText("Set ETH to 10x isolated?")).toBeTruthy();
    expect(screen.getByTestId("single-write-row-current").textContent).toContain("5x · Isolated");
    expect(screen.getByText(/Also applies to your own orders in this coin\./)).toBeTruthy();
    expect(screen.getByTestId("single-write-status").textContent).toBe(
      "Not changed: add margin to the position first.",
    );
  });
});

describe("BotSingleActionWriteReceipt", () => {
  it("TWAP 回执带 twapId", () => {
    render(
      <BotSingleActionWriteReceipt
        card={{ approvalId: "a-1", kind: "twap", intent: TWAP.intent as never, outcome: DONE }}
      />,
    );
    expect(screen.getByTestId("bot-approval-receipt-a-1").textContent).toContain(
      "TWAP · ETHTWAP running · #19797",
    );
  });
});
