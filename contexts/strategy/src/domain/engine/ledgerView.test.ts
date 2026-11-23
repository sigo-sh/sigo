import { describe, expect, it } from "vitest";

import { compileForTest } from "../script/__fixtures__/loadCompiled";
import { RunConfigSchema } from "../value-objects/runConfig";
import { stepEngine } from "./session";

const config = RunConfigSchema.parse({
  coin: "ETH",
  interval: "1h",
  leverage: 1,
  initialCapital: "1000",
  costs: { hlFeeRate: "0", slippageBps: 0 },
});
const market = { coin: "ETH", szDecimals: 3, maxLeverage: 20, marginTiers: [] };
const candle = (time: number) => ({
  time,
  open: "100",
  high: "100",
  low: "100",
  close: "100",
  volume: "1",
});

it.each(["long", "short"] as const)("模拟 %s 持仓视图是真实模拟持仓；未成交前是 0", (direction) => {
  const { script } = compileForTest(
    `state.size = strategy.position_size; state.price = strategy.position_avg_price; strategy.entry('L', '${direction}', { qty: 0.1, qty_type: 'fixed' });`,
  );
  const first = stepEngine({
    script,
    config,
    market,
    snapshot: null,
    candle: candle(0),
    funding: [],
    mode: "trade",
  });
  expect(JSON.parse(first.snapshot.signal.state)).toEqual({ size: 0, price: 0 });
  const second = stepEngine({
    script,
    config,
    market,
    snapshot: first.snapshot,
    candle: candle(3600000),
    funding: [],
    mode: "trade",
  });
  expect(JSON.parse(second.snapshot.signal.state)).toEqual({
    size: direction === "long" ? 0.1 : -0.1,
    price: 100,
  });
});

describe("信号与撮合解耦", () => {
  it("相同脚本在实盘只返回意图，账本 / pending 逐字不动，持仓字段来自注入视图", () => {
    const { script } = compileForTest(
      "state.size = strategy.position_size; state.price = strategy.position_avg_price; strategy.entry('S', 'short');",
    );
    const initial = stepEngine({
      script,
      config,
      market,
      snapshot: null,
      candle: candle(0),
      funding: [],
      mode: "warmup",
    });
    const result = stepEngine({
      script,
      config,
      market,
      snapshot: initial.snapshot,
      candle: candle(3600000),
      funding: [],
      mode: "trade",
      signalOnly: {
        position: { size: "0.3", entryPrice: "123.45", direction: "short" },
        equity: "500",
      },
    });
    expect(result.intents).toMatchObject([{ kind: "entry", id: "S" }]);
    expect(JSON.parse(result.snapshot.signal.state)).toEqual({ size: -0.3, price: 123.45 });
    expect(JSON.stringify(result.snapshot.ledger)).toBe(JSON.stringify(initial.snapshot.ledger));
    expect(result.snapshot.pending).toEqual(initial.snapshot.pending);
    expect(result.events).toEqual({ fills: [], trades: [], skippedOrders: [], equity: null });
  });
});
