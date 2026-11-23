import { z } from "zod";

export const observationRefSchema = z.object({
  kind: z.literal("observation"),
  id: z.string(),
  barsAgo: z.number().optional(),
});

export const numericValueSchema = z.union([
  z.number(),
  z.object({ kind: z.literal("parameter"), id: z.string() }),
]);

export const levelSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("price"), value: numericValueSchema }),
  z.object({ kind: z.literal("percent"), value: numericValueSchema }),
]);

export const structuredParameterSchema = z.object({
  id: z.string(),
  title: z.string(),
  kind: z.enum(["int", "float"]),
  defval: z.number(),
  minval: z.number().optional(),
  maxval: z.number().optional(),
});

export const customInputBindingSchema = z.union([
  z.number(),
  observationRefSchema,
  z.object({ kind: z.literal("parameter"), id: z.string() }),
]);

const comparedSideSchema = z.discriminatedUnion("kind", [
  observationRefSchema,
  z.object({ kind: z.literal("parameter"), id: z.string() }),
]);

/** 不含嵌套的条件：比较、穿越、真值。 */
const leafConditionSchema = z.union([
  z.object({
    left: observationRefSchema,
    right: comparedSideSchema,
    kind: z.literal("compare"),
    op: z.enum(["lt", "lte", "eq", "neq", "gte", "gt"]),
  }),
  z.object({
    left: observationRefSchema,
    right: comparedSideSchema,
    kind: z.literal("cross"),
    direction: z.enum(["above", "below"]),
  }),
  z.object({ kind: z.literal("true"), observation: observationRefSchema }),
]);

/** 条件树（与 / 或 / 非可嵌套）：递归类型须显式写出，zod 推不出自引用。 */
export type WireStructuredCondition =
  | z.output<typeof leafConditionSchema>
  | { kind: "and" | "or"; conditions: WireStructuredCondition[] }
  | { kind: "not"; condition: WireStructuredCondition };

export const structuredConditionSchema: z.ZodType<
  WireStructuredCondition,
  WireStructuredCondition
> = z.lazy(() =>
  z.union([
    leafConditionSchema,
    z.object({ kind: z.enum(["and", "or"]), conditions: z.array(structuredConditionSchema) }),
    z.object({ kind: z.literal("not"), condition: structuredConditionSchema }),
  ]),
);

export const structuredObservationSchema = z.union([
  z.object({
    kind: z.literal("price"),
    field: z.enum(["open", "high", "low", "close", "volume"]),
    id: z.string(),
    coin: z.string().optional(),
    interval: z.enum(["15m", "1h", "4h", "1d"]).optional(),
    label: z.string().optional(),
  }),
  z.object({
    kind: z.literal("candle"),
    field: z.literal("tradeCount"),
    id: z.string(),
    coin: z.string().optional(),
    interval: z.enum(["15m", "1h", "4h", "1d"]).optional(),
    label: z.string().optional(),
  }),
  z.object({
    kind: z.literal("candle"),
    field: z.enum(["utcHour", "utcMinute", "utcWeekday"]),
    id: z.string(),
    label: z.string().optional(),
  }),
  z.object({
    kind: z.literal("funding"),
    field: z.enum(["rate", "premium"]),
    id: z.string(),
    coin: z.string().optional(),
    label: z.string().optional(),
  }),
  z.object({
    kind: z.literal("market"),
    field: z.enum([
      "openInterest",
      "openInterestChange",
      "markOracleBasis",
      "volume24h",
      "predictedFundingRate",
      "binancePredictedFundingRate",
      "bybitPredictedFundingRate",
      "binanceFundingSpread",
      "bybitFundingSpread",
    ]),
    id: z.string(),
    coin: z.string().optional(),
    label: z.string().optional(),
  }),
  z.object({
    kind: z.literal("position"),
    field: z.enum(["direction", "hasPosition", "barsSinceOpen", "barsSinceClose"]),
    id: z.string(),
    label: z.string().optional(),
  }),
  z.object({
    kind: z.literal("gainSinceEntry"),
    id: z.string(),
    label: z.string().optional(),
  }),
  z.object({
    indicator: z.enum(["sma", "ema", "rsi", "highest", "lowest", "change", "rma"]),
    length: numericValueSchema,
    source: observationRefSchema,
    kind: z.literal("indicator"),
    id: z.string(),
    label: z.string().optional(),
  }),
  z.object({
    indicator: z.literal("stdev"),
    length: numericValueSchema,
    source: observationRefSchema,
    kind: z.literal("indicator"),
    id: z.string(),
    biased: z.boolean().optional(),
    label: z.string().optional(),
  }),
  z.object({
    indicator: z.literal("tr"),
    kind: z.literal("indicator"),
    id: z.string(),
    handleNa: z.boolean().optional(),
    label: z.string().optional(),
  }),
  z.object({
    indicator: z.literal("atr"),
    length: numericValueSchema,
    kind: z.literal("indicator"),
    id: z.string(),
    label: z.string().optional(),
  }),
  z.object({
    indicator: z.literal("bb"),
    mult: numericValueSchema,
    output: z.enum(["middle", "upper", "lower"]),
    length: numericValueSchema,
    source: observationRefSchema,
    kind: z.literal("indicator"),
    id: z.string(),
    label: z.string().optional(),
  }),
  z.object({
    indicator: z.literal("macd"),
    fastLength: numericValueSchema,
    slowLength: numericValueSchema,
    signalLength: numericValueSchema,
    output: z.enum(["macd", "signal", "histogram"]),
    source: observationRefSchema,
    kind: z.literal("indicator"),
    id: z.string(),
    label: z.string().optional(),
  }),
  z.object({
    kind: z.literal("custom"),
    libraryId: z.string(),
    id: z.string(),
    revision: z.number().optional(),
    inputs: z.record(z.string(), customInputBindingSchema).optional(),
    label: z.string().optional(),
  }),
]);

export const pinnedCustomObservationSchema = z.object({
  name: z.string(),
  description: z.string(),
  output: z.enum(["number", "boolean"]),
  inputs: z.array(
    z.object({
      name: z.string(),
      label: z.string(),
      kind: z.enum(["number", "boolean"]),
    }),
  ),
  code: z.string(),
  libraryId: z.string(),
  revision: z.number(),
});

export const structuredActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("open"),
    direction: z.enum(["long", "short"]),
    entryId: z.string(),
    size: z
      .object({
        kind: z.enum(["percent_of_equity", "cash", "fixed", "risk"]),
        value: numericValueSchema,
      })
      .optional(),
    limitPrice: z.object({ kind: z.literal("percent"), value: numericValueSchema }).optional(),
    triggerPrice: z.object({ kind: z.literal("percent"), value: numericValueSchema }).optional(),
    exit: z
      .object({
        id: z.string(),
        stopLoss: z
          .discriminatedUnion("kind", [
            z.object({ kind: z.literal("price"), value: numericValueSchema }),
            z.object({
              kind: z.literal("percent"),
              value: numericValueSchema,
              reference: z.literal("signalClose").optional(),
            }),
          ])
          .optional(),
        takeProfit: z
          .discriminatedUnion("kind", [
            z.object({ kind: z.literal("price"), value: numericValueSchema }),
            z.object({ kind: z.literal("percent"), value: numericValueSchema }),
          ])
          .optional(),
        takeProfitTiers: z
          .array(z.object({ level: levelSchema, qtyPercent: z.number() }))
          .optional(),
        trailingStop: z
          .object({
            distance: levelSchema,
            activationPrice: z
              .object({ kind: z.literal("percent"), value: numericValueSchema })
              .optional(),
          })
          .optional(),
        reason: z.string().optional(),
      })
      .optional(),
    reason: z.string().optional(),
    notify: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("close"),
    entryId: z.string(),
    reason: z.string().optional(),
    notify: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("add"),
    entryId: z.string(),
    size: z.object({
      kind: z.enum(["percent_of_equity", "cash", "fixed", "risk"]),
      value: numericValueSchema,
    }),
    maxAdds: z
      .union([z.number(), z.object({ kind: z.literal("parameter"), id: z.string() })])
      .optional(),
    reason: z.string().optional(),
    notify: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("reduce"),
    entryId: z.string(),
    percent: numericValueSchema,
    reason: z.string().optional(),
    notify: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("skip"), notify: z.boolean().optional() }),
  z.object({ kind: z.literal("notify"), notify: z.literal(true).optional() }),
]);

export const exitManagementActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("moveStop"),
    to: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("breakeven") }),
      z.object({
        kind: z.literal("percent"),
        side: z.enum(["profit", "loss"]),
        value: numericValueSchema,
      }),
    ]),
  }),
  z.object({
    kind: z.literal("moveTakeProfit"),
    to: z.object({ kind: z.literal("percent"), value: numericValueSchema }),
  }),
]);

export const structuredDefinitionSchema = z.object({
  schemaVersion: z.literal(1),
  parameters: z.array(structuredParameterSchema),
  observations: z.array(structuredObservationSchema),
  rules: z.object({
    entryExit: z.array(
      z.object({
        id: z.string(),
        condition: structuredConditionSchema,
        action: structuredActionSchema,
        name: z.string().optional(),
        enabled: z.boolean().optional(),
      }),
    ),
    exitManagement: z
      .array(
        z.object({
          id: z.string(),
          condition: structuredConditionSchema,
          action: exitManagementActionSchema,
          name: z.string().optional(),
          enabled: z.boolean().optional(),
        }),
      )
      .optional(),
  }),
  customObservations: z.array(pinnedCustomObservationSchema).optional(),
});

export const structuredIssueSchema = z.object({
  code: z.string(),
  path: z.array(z.union([z.string(), z.number()])),
  ruleId: z.exactOptional(z.string()),
  message: z.string(),
});

export const scriptIssueSchema = z.object({
  message: z.string(),
  line: z.number(),
  column: z.number(),
});

export const customObservationIssueSchema = z.object({
  code: z.string(),
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
  line: z.exactOptional(z.number()),
  column: z.exactOptional(z.number()),
});
