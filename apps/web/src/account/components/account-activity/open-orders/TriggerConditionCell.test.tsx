// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { Order, PerpMarket } from "@sigla/perps/testing";

import { cleanup, render } from "@/platform/i18n/renderWithI18n.fixture";

import { TriggerConditionCell } from "./TriggerConditionCell";

// SOL szDecimals=2 ⇒ 价格最多 4 位小数、5 sig figs
const sol = new PerpMarket({
  coin: "SOL",
  assetIndex: 5,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});

function trailing(triggerCondition: string, triggerPrice = "0"): Order {
  return new Order({
    oid: 1,
    coin: "SOL",
    side: "sell",
    limitPrice: "0",
    size: "1",
    originalSize: "1",
    timestamp: 0,
    reduceOnly: false,
    orderType: "Trailing Stop Market",
    triggerCondition,
    triggerPrice,
    tif: "Gtc",
    isPositionTpsl: false,
  });
}

describe("TriggerConditionCell（SIGLA-1239：价格按自身量级定长，不依赖 mid）", () => {
  afterEach(cleanup);

  it("未激活：激活价按自身 5 sig figs 补尾零（85.29 → 85.290）", () => {
    const { container } = render(
      <TriggerConditionCell
        order={trailing("Activation above 85.29, retracement 5.5%, best waiting")}
        market={sol}
      />,
    );
    expect(container.textContent).toBe("Activate: 85.290 / Retracement: 5.5%");
  });

  it("已激活：触发价按自身量级定长（11.93 → 11.930）", () => {
    const { container } = render(
      <TriggerConditionCell
        order={trailing("Activation immediate, retracement 5%, best 12.5", "11.93")}
        market={sol}
      />,
    );
    expect(container.textContent).toBe("Trigger: 11.930 / Retracement: 5%");
  });
});
