import {
  CANDLE_FIELDS,
  CANDLE_OBSERVATION_INTERVALS,
  MARKET_OBSERVATION_FIELDS,
  type UTC_CANDLE_FIELDS,
} from "../signal/candleObservation";
import { MAX_BARS_BACK } from "../signal/runtime";
import type { StructuredObservation } from "./definition";

// 内置观察点目录（SIG-210 / SIG-212，spec §14.2 / §14.6）：规则编辑器「从内置观察点里挑一个新加条件」的选项，以及把定义里的
// 观察点反查成目录项（规则视图展示用）。名字与说明不在这里：壳按 `id` 翻译。

export type BuiltinObservationCategory = "price" | "indicator" | "market" | "position" | "time";

type IndicatorName =
  | "sma"
  | "ema"
  | "rsi"
  | "highest"
  | "lowest"
  | "change"
  | "rma"
  | "stdev"
  | "tr"
  | "atr"
  | "bb"
  | "macd";
type PositionField = "hasPosition" | "direction" | "barsSinceOpen" | "barsSinceClose";

export type BuiltinObservationId =
  | `price.${(typeof CANDLE_FIELDS)[number]}`
  | "candle.tradeCount"
  | `time.${(typeof UTC_CANDLE_FIELDS)[number]}`
  | "funding.rate"
  | "funding.premium"
  | `market.${(typeof MARKET_OBSERVATION_FIELDS)[number]}`
  | `position.${PositionField}`
  | "position.gainSinceEntry"
  | `indicator.${IndicatorName}`;

export type CandleField = (typeof CANDLE_FIELDS)[number];
export type CandleInterval = (typeof CANDLE_OBSERVATION_INTERVALS)[number];

/** 指标的数值设置（长度、倍数）的字段名。 */
export const OBSERVATION_NUMBER_KEYS = [
  "length",
  "mult",
  "fastLength",
  "slowLength",
  "signalLength",
] as const;
export type ObservationNumberKey = (typeof OBSERVATION_NUMBER_KEYS)[number];

/** 指标的数值设置（长度、倍数）：整数 / 小数，取值范围同结构化校验。 */
export interface BuiltinNumberSetting {
  readonly key: ObservationNumberKey;
  readonly kind: "int" | "float";
  /** 缺省值（文本，同草稿）。 */
  readonly default: string;
  readonly min: number;
  /** 下限不含本身（布林倍数须大于 0）。 */
  readonly minExclusive?: boolean;
  readonly max?: number;
}

/** 观察点的数值设置之外的选择：指标读哪条价格、布林 / MACD 取哪条线、哪个币、哪个周期（null = 跟运行配置）。 */
export interface BuiltinObservationSelectors {
  readonly source?: { readonly options: readonly CandleField[]; readonly default: CandleField };
  readonly output?: { readonly options: readonly string[]; readonly default: string };
  readonly coin?: true;
  readonly interval?: { readonly options: readonly CandleInterval[] };
}

export interface BuiltinObservationEntry {
  readonly id: BuiltinObservationId;
  readonly category: BuiltinObservationCategory;
  /** 内置观察点都给数值（真 / 假型只有自定义观察点）。 */
  readonly output: "number";
  readonly settings: readonly BuiltinNumberSetting[];
  readonly selectors: BuiltinObservationSelectors;
  /** 新加条件选「一个数值」时，阈值参数的类型与范围（如 RSI 0–100、UTC 小时 0–23）。 */
  readonly threshold: {
    readonly kind: "int" | "float";
    readonly min?: number;
    readonly max?: number;
  };
  /**
   * 「取前几根」上限：内置观察点都支持取前几根（spec §14.2 / SIG-199 / SIG-201）。直接读价格序列或行情归档的（价格、成交笔数、
   * 资金费、分钟行情）单处最多 5000；其余（指标、持仓、K 线时间）要在策略状态里记历史值，200 是整个策略所有观察点合计的
   * 历史值预算（`indicator_lookback_limit`），单处取满就没有余量给别处。
   */
  readonly maxBarsAgo: number;
  /** 分钟行情（SIG-209）：历史从开采那天起积累，回测早段为未知。 */
  readonly collectedSinceLaunch?: true;
}

/** 指标、持仓、K 线时间的历史值：整个策略所有观察点合计 200 个（`validateDefinitionCore` 的 `MAX_INDICATOR_HISTORY`）。 */
const MAX_HISTORY_BARS_AGO = 200;
const LENGTH_RANGE = { kind: "int", min: 1, max: MAX_BARS_BACK } as const;
const length = (value: number): BuiltinNumberSetting => ({
  key: "length",
  ...LENGTH_RANGE,
  default: String(value),
});
const PRICE_SOURCE = { options: CANDLE_FIELDS, default: "close" } as const;
const CANDLE_SELECTORS = {
  coin: true,
  interval: { options: CANDLE_OBSERVATION_INTERVALS },
} as const;
const INDICATOR_SOURCE = { source: PRICE_SOURCE, ...CANDLE_SELECTORS } as const;
const FLOAT = { kind: "float" } as const;
const NON_NEGATIVE = { kind: "float", min: 0 } as const;
const COUNT = { kind: "int", min: 0 } as const;

function entry(
  id: BuiltinObservationId,
  category: BuiltinObservationCategory,
  threshold: BuiltinObservationEntry["threshold"],
  rest: Partial<Omit<BuiltinObservationEntry, "id" | "category" | "threshold" | "output">> = {},
): BuiltinObservationEntry {
  return {
    id,
    category,
    output: "number",
    settings: [],
    selectors: {},
    threshold,
    maxBarsAgo: MAX_HISTORY_BARS_AGO,
    ...rest,
  };
}

function indicator(
  name: IndicatorName,
  threshold: BuiltinObservationEntry["threshold"],
  settings: readonly BuiltinNumberSetting[],
  selectors: BuiltinObservationSelectors = INDICATOR_SOURCE,
): BuiltinObservationEntry {
  return entry(`indicator.${name}`, "indicator", threshold, { settings, selectors });
}

export const BUILTIN_OBSERVATIONS: readonly BuiltinObservationEntry[] = [
  ...CANDLE_FIELDS.map((field) =>
    entry(`price.${field}`, "price", NON_NEGATIVE, {
      selectors: CANDLE_SELECTORS,
      maxBarsAgo: MAX_BARS_BACK,
    }),
  ),
  entry("candle.tradeCount", "price", COUNT, {
    selectors: CANDLE_SELECTORS,
    maxBarsAgo: MAX_BARS_BACK,
  }),
  indicator("rsi", { kind: "float", min: 0, max: 100 }, [length(14)]),
  indicator("ema", NON_NEGATIVE, [length(20)]),
  indicator("sma", NON_NEGATIVE, [length(20)]),
  indicator("rma", NON_NEGATIVE, [length(14)]),
  indicator("highest", NON_NEGATIVE, [length(20)]),
  indicator("lowest", NON_NEGATIVE, [length(20)]),
  indicator("change", FLOAT, [length(1)]),
  indicator("stdev", NON_NEGATIVE, [length(20)]),
  indicator("atr", NON_NEGATIVE, [length(14)], {}),
  indicator("tr", NON_NEGATIVE, [], {}),
  indicator(
    "bb",
    NON_NEGATIVE,
    [length(20), { key: "mult", kind: "float", default: "2", min: 0, minExclusive: true }],
    { ...INDICATOR_SOURCE, output: { options: ["middle", "upper", "lower"], default: "middle" } },
  ),
  indicator(
    "macd",
    FLOAT,
    [
      { key: "fastLength", ...LENGTH_RANGE, default: "12" },
      { key: "slowLength", ...LENGTH_RANGE, default: "26" },
      { key: "signalLength", ...LENGTH_RANGE, default: "9" },
    ],
    { ...INDICATOR_SOURCE, output: { options: ["macd", "signal", "histogram"], default: "macd" } },
  ),
  entry("funding.rate", "market", FLOAT, { selectors: { coin: true }, maxBarsAgo: MAX_BARS_BACK }),
  entry("funding.premium", "market", FLOAT, {
    selectors: { coin: true },
    maxBarsAgo: MAX_BARS_BACK,
  }),
  ...MARKET_OBSERVATION_FIELDS.map((field) =>
    entry(
      `market.${field}`,
      "market",
      field === "openInterest" || field === "volume24h" ? NON_NEGATIVE : FLOAT,
      { selectors: { coin: true }, collectedSinceLaunch: true, maxBarsAgo: MAX_BARS_BACK },
    ),
  ),
  entry("position.hasPosition", "position", { kind: "int", min: 0, max: 1 }),
  entry("position.direction", "position", { kind: "int", min: -1, max: 1 }),
  entry("position.barsSinceOpen", "position", COUNT),
  entry("position.barsSinceClose", "position", COUNT),
  entry("position.gainSinceEntry", "position", FLOAT),
  entry("time.utcHour", "time", { kind: "int", min: 0, max: 23 }),
  entry("time.utcMinute", "time", { kind: "int", min: 0, max: 59 }),
  entry("time.utcWeekday", "time", { kind: "int", min: 0, max: 6 }),
];

const BY_ID = new Map(BUILTIN_OBSERVATIONS.map((item) => [item.id, item]));

export function builtinObservationEntry(id: BuiltinObservationId): BuiltinObservationEntry {
  return BY_ID.get(id)!;
}

/** 定义里的观察点对应的目录项；自定义观察点为 null。 */
export function builtinObservationOf(
  observation: Pick<StructuredObservation, "kind">,
): BuiltinObservationEntry | null {
  const id = builtinObservationIdOf(observation);
  return id === null ? null : (BY_ID.get(id) ?? null);
}

/** 定义里的观察点对应的目录项 ID；自定义观察点为 null。 */
export function builtinObservationIdOf(
  observation: Pick<StructuredObservation, "kind">,
): BuiltinObservationId | null {
  const fields = observation as unknown as Record<string, unknown>;
  const value = (key: string) => String(fields[key]);
  switch (observation.kind) {
    case "price":
      return `price.${value("field")}` as BuiltinObservationId;
    case "candle":
      return (
        fields["field"] === "tradeCount" ? "candle.tradeCount" : `time.${value("field")}`
      ) as BuiltinObservationId;
    case "funding":
      return `funding.${value("field")}` as BuiltinObservationId;
    case "market":
      return `market.${value("field")}` as BuiltinObservationId;
    case "position":
      return `position.${value("field")}` as BuiltinObservationId;
    case "gainSinceEntry":
      return "position.gainSinceEntry";
    case "indicator":
      return `indicator.${value("indicator")}` as BuiltinObservationId;
    case "custom":
      return null;
  }
}
