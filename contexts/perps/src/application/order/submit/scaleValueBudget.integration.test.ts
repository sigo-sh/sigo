import { describe, expect, it } from "vitest";

import type { Cloid, CloidGenerator } from "@sigla/shared-kernel";
import { DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { summarizeOrderConfirmation } from "../../../domain/calculators/orderConfirmationSummary";
import { computeScaleLadder } from "../../../domain/calculators/scaleLadder";
import { OrderSession } from "../../../domain/entities/OrderSession";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { OrderDraft } from "../../../domain/value-objects/orderDraftTypes";
import { probeTicket, type TicketProbeContext } from "../ticket/__fixtures__/ticketProbe";
import { prepareOrderSubmission } from "./OrderSubmitter";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

const scaleValueDraft: OrderDraft = {
  side: "buy",
  tab: "scale",
  orderBasis: "value",
  sizeInput: "",
  valueInput: "90",
  marginInput: "",
  price: "",
  triggerPrice: "",
  tif: "Gtc",
  reduceOnly: false,
  tpsl: {
    enabled: false,
    tpTriggerPrice: "",
    slTriggerPrice: "",
    tpGain: "",
    slLoss: "",
    amountUnit: "%",
    tpInputSource: "trigger",
    slInputSource: "trigger",
  },
  twapRunningDays: "",
  twapRunningHours: "",
  twapRunningMinutes: "30",
  twapRandomize: false,
  twapAdvancedEnabled: false,
  twapTriggerPrice: "",
  twapMaxPrice: "",
  twapMinPrice: "",
  scaleStartPrice: "2400",
  scaleEndPrice: "2300",
  scaleTotalOrders: "5",
  scaleSizeSkew: "2",
  trailingRetracement: "",
  trailingRetracementUnit: "percent",
  trailingActivationEnabled: false,
  trailingActivationPrice: "",
};

function assessAt(mid: string, draft: OrderDraft = scaleValueDraft) {
  const context: TicketProbeContext = {
    market,
    leverage: 25,
    marginMode: "isolated",
    canUseTradingMode: true,
    maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
    mid,
    mark: mid,
  };
  // 经 runtime 测试面（ADR-0107 决策 6）；`codes` 为一次提交尝试后可见的原因。
  const { verdict, codes } = probeTicket(draft, context);
  return { canSubmit: verdict.canSubmit, vars: verdict.canSubmit ? verdict.vars : null, codes };
}

function makeSession(): OrderSession {
  let index = 1;
  const cloidGen: CloidGenerator = {
    next: () => {
      const cloid = `0x${index.toString(16).padStart(32, "0")}` as Cloid;
      index += 1;
      return cloid;
    },
  };
  return new OrderSession({ cloidGen });
}

describe("Scale Value budget application flow", () => {
  it("assessment、确认摘要与 prepared bulk entries 消费同一份 mid-independent children", () => {
    const assessment = assessAt("2458");
    const movedMidAssessment = assessAt("3000");
    expect(assessment.vars).toEqual(movedMidAssessment.vars);
    if (assessment.vars?.kind !== "scale") throw new Error("expected scale vars");
    expect(assessment.vars.size).toBe("0.0384");

    const summary = summarizeOrderConfirmation({ request: assessment.vars });
    const canonicalLadder = computeScaleLadder(
      {
        side: assessment.vars.side,
        startPrice: assessment.vars.startPrice,
        endPrice: assessment.vars.endPrice,
        totalOrders: assessment.vars.totalOrders,
        sizeSkew: assessment.vars.sizeSkew,
        totalSize: assessment.vars.size,
      },
      assessment.vars.market,
    );
    const prepared = prepareOrderSubmission(assessment.vars, makeSession());
    if (prepared.action !== "order") throw new Error("expected bulk order action");

    const expectedPrices = ["2400", "2375", "2350", "2325", "2300"];
    const expectedSizes = ["0.0051", "0.0064", "0.0076", "0.0089", "0.0102"];
    const ladder = summary.order.kind === "scale" ? summary.order.ladder : null;
    expect(ladder?.start.price.toFixed()).toBe("2400");
    expect(ladder?.start.size.toFixed()).toBe("0.0051");
    expect(ladder?.end.price.toFixed()).toBe("2300");
    expect(ladder?.end.size.toFixed()).toBe("0.0102");
    expect(summary.orderValue?.toFixed(2)).toBe("89.45");
    expect(canonicalLadder.suborders.map(({ price }) => price.toFixed())).toEqual(expectedPrices);
    expect(canonicalLadder.suborders.map(({ size }) => size.toFixed())).toEqual(expectedSizes);
    expect(prepared.entries.map(({ price }) => price)).toEqual(expectedPrices);
    expect(prepared.entries.map(({ size }) => size)).toEqual(expectedSizes);
  });

  it("Value budget 的最终 children 低于每腿最小名义额时阻断提交", () => {
    const assessment = assessAt("1000", {
      ...scaleValueDraft,
      valueInput: "11",
      scaleStartPrice: "1000",
      scaleEndPrice: "1000",
      scaleTotalOrders: "2",
      scaleSizeSkew: "1",
    });

    expect(assessment).toMatchObject({
      canSubmit: false,
      vars: null,
      codes: ["belowScaleMinNotional"],
    });
  });

  it("Value budget 解析为 sub-lot canonical total 时沿用 missingSize blocker", () => {
    const assessment = assessAt("2400", { ...scaleValueDraft, valueInput: "0.1" });

    expect(assessment).toMatchObject({
      canSubmit: false,
      vars: null,
      codes: ["missingSize"],
    });
  });
});
