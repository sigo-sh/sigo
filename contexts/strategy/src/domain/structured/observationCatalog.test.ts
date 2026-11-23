import { describe, expect, it } from "vitest";

import { RICH_DEFINITION } from "../../application/views/rule-editor/__fixtures__/ruleDefinitions";
import {
  CANDLE_FIELDS,
  MARKET_OBSERVATION_FIELDS,
  UTC_CANDLE_FIELDS,
} from "../signal/candleObservation";
import { BUILTIN_OBSERVATIONS, builtinObservationOf } from "./observationCatalog";

describe("内置观察点目录（SIG-210 / SIG-212）", () => {
  it("覆盖结构化定义能写的全部内置观察点，ID 不重复", () => {
    const ids = BUILTIN_OBSERVATIONS.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(
      expect.arrayContaining([
        ...CANDLE_FIELDS.map((field) => `price.${field}`),
        ...UTC_CANDLE_FIELDS.map((field) => `time.${field}`),
        ...MARKET_OBSERVATION_FIELDS.map((field) => `market.${field}`),
        "candle.tradeCount",
        "funding.rate",
        "funding.premium",
        "position.hasPosition",
        "position.direction",
        "position.barsSinceOpen",
        "position.barsSinceClose",
        "position.gainSinceEntry",
        ...[
          "sma",
          "ema",
          "rsi",
          "highest",
          "lowest",
          "change",
          "rma",
          "stdev",
          "tr",
          "atr",
          "bb",
          "macd",
        ].map((name) => `indicator.${name}`),
      ]),
    );
    // 价格 5 + 成交笔数 1 + 指标 12 + 资金费 2 + 分钟行情 9 + 持仓 5 + 时间 3
    expect(ids).toHaveLength(37);
  });

  it("定义里的观察点反查目录项；自定义观察点为 null", () => {
    expect(
      RICH_DEFINITION.observations.map(
        (observation) => builtinObservationOf(observation)?.id ?? null,
      ),
    ).toEqual([
      "price.close",
      "price.high",
      "indicator.rsi",
      "indicator.highest",
      "price.close",
      "funding.rate",
      "position.gainSinceEntry",
      "time.utcHour",
      null,
    ]);
    expect(
      [
        "price.close",
        "candle.tradeCount",
        "funding.rate",
        "market.openInterest",
        "indicator.rsi",
        "time.utcHour",
      ].map((id) => BUILTIN_OBSERVATIONS.find((entry) => entry.id === id)?.maxBarsAgo),
    ).toEqual([5000, 5000, 5000, 5000, 200, 200]);
    expect(builtinObservationOf({ kind: "position", field: "direction" } as never)).toMatchObject({
      category: "position",
      threshold: { kind: "int", min: -1, max: 1 },
    });
  });
});
