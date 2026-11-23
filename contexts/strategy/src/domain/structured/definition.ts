import { z } from "zod";

import {
  CANDLE_FIELDS,
  CANDLE_OBSERVATION_INTERVALS,
  MARKET_OBSERVATION_FIELDS,
  UTC_CANDLE_FIELDS,
} from "../signal/candleObservation";
import { MAX_INPUT_TITLE_LENGTH, MAX_TAKE_PROFIT_TIERS } from "../signal/dsl";
import { MAX_BARS_BACK } from "../signal/runtime";
import { RunConfigSchema } from "../value-objects/runConfig";
import { CustomObservationContentSchema } from "./customObservationContent";

const Id = z.string().min(1).max(64);
const Label = z.string().min(1).max(200);
const Reason = z.string().max(200);
const NumberValue = z.number();

export const ParameterSchema = z.strictObject({
  id: Id,
  title: z.string().min(1).max(MAX_INPUT_TITLE_LENGTH),
  kind: z.enum(["int", "float"]),
  defval: NumberValue,
  minval: NumberValue.optional(),
  maxval: NumberValue.optional(),
});

export const ParameterRef = z.strictObject({ kind: z.literal("parameter"), id: Id });
export const ObservationRef = z.strictObject({
  kind: z.literal("observation"),
  id: Id,
  barsAgo: z.number().int().min(0).max(MAX_BARS_BACK).optional(),
});
export const Operand = z.discriminatedUnion("kind", [ObservationRef, ParameterRef]);
export const NumericValue = z.union([NumberValue, ParameterRef], {
  error: "Expected a number or a parameter reference",
});

// 自定义观察点（SIG-202）的输入绑定：策略里的观察点、参数或数值，按输入名给。
const CustomInputBinding = z.union([NumberValue, Operand], {
  error: "Expected a number, a parameter reference, or an observation reference",
});

const observation = { id: Id, label: Label.optional() };
const candleSelector = {
  coin: RunConfigSchema.shape.coin.optional(),
  interval: z.enum(CANDLE_OBSERVATION_INTERVALS).optional(),
};

const indicator = { ...observation, kind: z.literal("indicator") };
const sourceIndicator = { ...indicator, source: ObservationRef };
const windowIndicator = { ...sourceIndicator, length: NumericValue };

export const ObservationSchema = z.discriminatedUnion(
  "kind",
  [
    z.strictObject({
      ...observation,
      kind: z.literal("price"),
      field: z.enum(CANDLE_FIELDS),
      ...candleSelector,
    }),
    z.discriminatedUnion("field", [
      z.strictObject({
        ...observation,
        kind: z.literal("candle"),
        field: z.literal("tradeCount"),
        ...candleSelector,
      }),
      z.strictObject({
        ...observation,
        kind: z.literal("candle"),
        field: z.enum(UTC_CANDLE_FIELDS),
      }),
    ]),
    z.strictObject({
      ...observation,
      kind: z.literal("funding"),
      field: z.enum(["rate", "premium"]),
      coin: candleSelector.coin,
    }),
    z.strictObject({
      ...observation,
      kind: z.literal("market"),
      field: z.enum(MARKET_OBSERVATION_FIELDS),
      coin: candleSelector.coin,
    }),
    z.strictObject({
      ...observation,
      kind: z.literal("position"),
      field: z.enum(["hasPosition", "direction", "barsSinceOpen", "barsSinceClose"]),
    }),
    // 持仓的浮动收益率 %（SIG-199）：多头 = 现价相对持仓均价涨了多少，空头 = 跌了多少；空仓为未知。
    z.strictObject({ ...observation, kind: z.literal("gainSinceEntry") }),
    z.discriminatedUnion(
      "indicator",
      [
        z.strictObject({
          ...windowIndicator,
          indicator: z.enum(["sma", "ema", "rsi", "highest", "lowest", "change", "rma"]),
        }),
        z.strictObject({
          ...windowIndicator,
          indicator: z.literal("stdev"),
          biased: z.boolean().optional(),
        }),
        z.strictObject({
          ...indicator,
          indicator: z.literal("tr"),
          handleNa: z.boolean().optional(),
        }),
        z.strictObject({ ...indicator, indicator: z.literal("atr"), length: NumericValue }),
        z.strictObject({
          ...windowIndicator,
          indicator: z.literal("bb"),
          mult: NumericValue,
          output: z.enum(["middle", "upper", "lower"]),
        }),
        z.strictObject({
          ...sourceIndicator,
          indicator: z.literal("macd"),
          fastLength: NumericValue,
          slowLength: NumericValue,
          signalLength: NumericValue,
          output: z.enum(["macd", "signal", "histogram"]),
        }),
      ],
      { error: "Expected a supported ta indicator" },
    ),
    // 引用观察点库里的一条（SIG-202）：保存时钉住 `revision`（缺省 = 库里最新），副本进 `customObservations`。
    z.strictObject({
      ...observation,
      kind: z.literal("custom"),
      libraryId: Id,
      revision: z.number().int().min(1).optional(),
      inputs: z.record(z.string(), CustomInputBinding).optional(),
    }),
  ],
  {
    error:
      "Expected a price, candle, funding, market, position, indicator, gainSinceEntry, or custom observation",
  },
);

/** 策略版本里钉住的观察点库副本（SIG-202）：保存时由平台按 `libraryId` + `revision` 从库里抄进来，库里再改也不影响它。 */
export const PinnedCustomObservationSchema = z.strictObject({
  libraryId: Id,
  revision: z.number().int().min(1),
  ...CustomObservationContentSchema.shape,
});

const operands = { left: ObservationRef, right: Operand };
const ComparisonSchema = z.strictObject({
  kind: z.literal("compare"),
  op: z.enum(["lt", "lte", "eq", "neq", "gte", "gt"]),
  ...operands,
});
const CrossingSchema = z.strictObject({
  kind: z.literal("cross"),
  direction: z.enum(["above", "below"]),
  ...operands,
});
/** 真 / 假型观察点的条件就是「为真」（SIG-202）；缺数据为未知。 */
const TruthSchema = z.strictObject({ kind: z.literal("true"), observation: ObservationRef });

export type StructuredCondition =
  | z.output<typeof ComparisonSchema>
  | z.output<typeof CrossingSchema>
  | z.output<typeof TruthSchema>
  | { readonly kind: "and" | "or"; readonly conditions: readonly StructuredCondition[] }
  | { readonly kind: "not"; readonly condition: StructuredCondition };

const ConditionSchema: z.ZodType<StructuredCondition> = z.lazy(() =>
  z.discriminatedUnion(
    "kind",
    [
      ComparisonSchema,
      CrossingSchema,
      TruthSchema,
      z.strictObject({
        kind: z.enum(["and", "or"]),
        conditions: z.array(ConditionSchema).min(1, "Give at least one child condition"),
      }),
      z.strictObject({ kind: z.literal("not"), condition: ConditionSchema }),
    ],
    { error: "Expected compare, cross, true, and, or, or not" },
  ),
);

const PercentLevel = z.strictObject({ kind: z.literal("percent"), value: NumericValue });
const PriceLevel = z.strictObject({ kind: z.literal("price"), value: NumericValue });
const Level = z.discriminatedUnion("kind", [PriceLevel, PercentLevel]);
const Exit = z.strictObject({
  id: Id,
  stopLoss: z
    .discriminatedUnion("kind", [
      PriceLevel,
      PercentLevel.extend({ reference: z.literal("signalClose").optional() }),
    ])
    .optional(),
  takeProfit: Level.optional(),
  takeProfitTiers: z
    .array(
      z.strictObject({
        level: Level,
        qtyPercent: z.number().gt(0).lte(100),
      }),
    )
    .min(1)
    .max(MAX_TAKE_PROFIT_TIERS)
    .optional(),
  trailingStop: z
    .strictObject({
      distance: Level,
      activationPrice: PercentLevel.optional(),
    })
    .optional(),
  reason: Reason.optional(),
});

const notifyOption = { notify: z.boolean().optional() };
const Size = z.strictObject({
  kind: z.enum(["percent_of_equity", "cash", "fixed", "risk"]),
  value: NumericValue,
});
const ActionSchema = z.discriminatedUnion(
  "kind",
  [
    z.strictObject({
      ...notifyOption,
      kind: z.literal("open"),
      direction: z.enum(["long", "short"]),
      entryId: Id,
      size: Size.optional(),
      limitPrice: PercentLevel.optional(),
      triggerPrice: PercentLevel.optional(),
      exit: Exit.optional(),
      reason: Reason.optional(),
    }),
    z.strictObject({
      ...notifyOption,
      kind: z.literal("close"),
      entryId: Id,
      reason: Reason.optional(),
    }),
    // 加仓 / 减仓（SIG-205）：作用于 `entryId` 开出、还开着的仓位；没有这笔仓位时规则不算成立，下面的规则照常判断。
    z.strictObject({
      ...notifyOption,
      kind: z.literal("add"),
      entryId: Id,
      size: Size,
      /** 这笔仓位最多加几次仓（整数 1–100，缺省 3）；到上限后这条规则不算成立。 */
      maxAdds: NumericValue.optional(),
      reason: Reason.optional(),
    }),
    z.strictObject({
      ...notifyOption,
      kind: z.literal("reduce"),
      entryId: Id,
      percent: NumericValue,
      reason: Reason.optional(),
    }),
    z.strictObject({ ...notifyOption, kind: z.literal("skip") }),
    z.strictObject({ kind: z.literal("notify"), notify: z.literal(true).optional() }),
  ],
  { error: "Expected an open, add, reduce, close, skip, or notify action" },
);

// 离场单管理组的动作（SIG-199）：作用在当前仓位已有的离场单上，价位相对持仓均价。`profit` / `loss` 按仓位方向取有利 / 不利一侧。
const ExitManagementActionSchema = z.discriminatedUnion(
  "kind",
  [
    z.strictObject({
      kind: z.literal("moveStop"),
      to: z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("breakeven") }),
        z.strictObject({
          kind: z.literal("percent"),
          side: z.enum(["profit", "loss"]),
          value: NumericValue,
        }),
      ]),
    }),
    z.strictObject({ kind: z.literal("moveTakeProfit"), to: PercentLevel }),
  ],
  { error: "Expected a moveStop or moveTakeProfit action" },
);

export const StructuredStrategyDefinitionSchema = z.strictObject({
  schemaVersion: z.literal(1),
  parameters: z.array(ParameterSchema),
  observations: z.array(ObservationSchema),
  /** 平台按 `custom` 观察点的引用填写（SIG-202）；请求里带的会被库里的副本替换。 */
  customObservations: z.array(PinnedCustomObservationSchema).optional(),
  rules: z.strictObject({
    entryExit: z.array(
      z.strictObject({
        id: Id,
        name: Label.optional(),
        enabled: z.boolean().optional(),
        condition: ConditionSchema,
        action: ActionSchema,
      }),
    ),
    exitManagement: z
      .array(
        z.strictObject({
          id: Id,
          name: Label.optional(),
          enabled: z.boolean().optional(),
          condition: ConditionSchema,
          action: ExitManagementActionSchema,
        }),
      )
      .optional(),
  }),
});

export type StructuredStrategyDefinition = z.output<typeof StructuredStrategyDefinitionSchema>;
export type StructuredAction = z.output<typeof ActionSchema>;
export type StructuredExitManagementAction = z.output<typeof ExitManagementActionSchema>;
export type StructuredLevel = z.output<typeof Level>;
export type StructuredNumericValue = z.output<typeof NumericValue>;
export type StructuredObservation = z.output<typeof ObservationSchema>;
export type StructuredObservationRef = z.output<typeof ObservationRef>;
export type StructuredParameter = z.output<typeof ParameterSchema>;
export type StructuredCustomObservation = Extract<StructuredObservation, { kind: "custom" }>;
export type PinnedCustomObservation = z.output<typeof PinnedCustomObservationSchema>;
export type CustomInputBinding = z.output<typeof CustomInputBinding>;

/** 钉住副本的键：库 ID + 修订号。 */
export function pinKey(libraryId: string, revision: number): string {
  return `${libraryId}@${revision}`;
}

/** 自定义观察点的输入绑到了另一个观察点（而不是参数或数值）。 */
export function isObservationBinding(
  binding: CustomInputBinding,
): binding is StructuredObservationRef {
  return typeof binding === "object" && binding.kind === "observation";
}

export interface StructuredStrategyIssue {
  readonly code: string;
  readonly path: readonly (string | number)[];
  readonly ruleId?: string;
  readonly message: string;
}

export interface InvalidStructuredStrategy {
  readonly ok: false;
  readonly error: "invalid_definition";
  readonly issues: readonly StructuredStrategyIssue[];
}
