// 观察点的文案（SIG-210）：内置目录项的名字 / 说明 / 类别、指标设置名、布林与 MACD 的线名，以及规则里观察点的显示名。context 只给
// 目录项 ID 与原始数值文本（`view.types.ts` 头注），这里按 ID 翻译。
import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import type {
  BuiltinObservationCategory,
  BuiltinObservationId,
  CandleField,
  ObservationNumberKey,
  ObservationSummary,
} from "@sigla/strategy";

import { numberText } from "./ruleCopy";

const BUILTIN_NAMES: Record<BuiltinObservationId, MessageDescriptor> = {
  "price.open": msg({ message: "Open", context: "candle-field" }),
  "price.high": msg({ message: "High", context: "candle-field" }),
  "price.low": msg({ message: "Low", context: "candle-field" }),
  "price.close": msg({ message: "Close", context: "candle-field" }),
  "price.volume": msg({ message: "Volume", context: "candle-field" }),
  "candle.tradeCount": msg`Trade count`,
  "time.utcHour": msg`Hour (UTC)`,
  "time.utcMinute": msg`Minute (UTC)`,
  "time.utcWeekday": msg`Weekday (UTC)`,
  "funding.rate": msg`Funding rate`,
  "funding.premium": msg`Funding premium`,
  "market.openInterest": msg`Open interest`,
  "market.openInterestChange": msg`Open interest change`,
  "market.markOracleBasis": msg`Mark–oracle basis`,
  "market.volume24h": msg`24h volume`,
  "market.predictedFundingRate": msg`Predicted funding rate`,
  "market.binancePredictedFundingRate": msg`Binance predicted funding`,
  "market.bybitPredictedFundingRate": msg`Bybit predicted funding`,
  "market.binanceFundingSpread": msg`Binance funding spread`,
  "market.bybitFundingSpread": msg`Bybit funding spread`,
  "position.hasPosition": msg`Has a position`,
  "position.direction": msg`Position direction`,
  "position.barsSinceOpen": msg`Bars since entry`,
  "position.barsSinceClose": msg`Bars since exit`,
  "position.gainSinceEntry": msg`Gain since entry`,
  "indicator.sma": msg`SMA`,
  "indicator.ema": msg`EMA`,
  "indicator.rsi": msg`RSI`,
  "indicator.highest": msg`Highest`,
  "indicator.lowest": msg`Lowest`,
  "indicator.change": msg({ message: "Change", context: "indicator" }),
  "indicator.rma": msg`RMA`,
  "indicator.stdev": msg`Std dev`,
  "indicator.tr": msg`True range`,
  "indicator.atr": msg`ATR`,
  "indicator.bb": msg`Bollinger band`,
  "indicator.macd": msg`MACD`,
};

/** 内置观察点的白话说明（挑观察点列表的副行）。 */
const BUILTIN_HINTS: Partial<Record<BuiltinObservationId, MessageDescriptor>> = {
  "indicator.rsi": msg`Momentum from 0 to 100`,
  "indicator.ema": msg`Moving average, recent candles weigh more`,
  "indicator.sma": msg`Plain moving average`,
  "indicator.rma": msg`Smoothed moving average`,
  "indicator.highest": msg`Highest value over the last candles`,
  "indicator.lowest": msg`Lowest value over the last candles`,
  "indicator.change": msg`Difference from N candles ago`,
  "indicator.stdev": msg`How spread out prices are`,
  "indicator.atr": msg`Average candle range`,
  "indicator.tr": msg`Range of one candle, gaps included`,
  "indicator.bb": msg`Average with bands above and below`,
  "indicator.macd": msg`Gap between a fast and a slow average`,
  "funding.rate": msg`Hourly funding on Hyperliquid`,
  "market.openInterest": msg`Open contracts, in coins`,
  "market.volume24h": msg`USD traded in the last 24 hours`,
  "position.gainSinceEntry": msg`Return from your average entry`,
  "position.direction": msg`1 long, -1 short, 0 flat`,
  "position.hasPosition": msg`1 with a position, 0 without`,
  "time.utcWeekday": msg`0 Sunday to 6 Saturday`,
};

const CATEGORY_NAMES: Record<BuiltinObservationCategory, MessageDescriptor> = {
  price: msg`Price`,
  indicator: msg({ message: "Indicators", context: "strategy-observation" }),
  market: msg`Market`,
  position: msg`Position`,
  time: msg`Time`,
};

const OUTPUT_NAMES: Record<string, MessageDescriptor> = {
  middle: msg`Bollinger middle`,
  upper: msg`Bollinger upper`,
  lower: msg`Bollinger lower`,
  macd: msg`MACD line`,
  signal: msg`MACD signal`,
  histogram: msg`MACD histogram`,
};

const SETTING_NAMES: Record<ObservationNumberKey, MessageDescriptor> = {
  length: msg`Length`,
  mult: msg`Band width`,
  fastLength: msg`Fast length`,
  slowLength: msg`Slow length`,
  signalLength: msg`Signal length`,
};

export function builtinName(i18n: I18n, id: BuiltinObservationId): string {
  return i18n._(BUILTIN_NAMES[id]);
}

export function builtinHint(i18n: I18n, id: BuiltinObservationId): string | null {
  const hint = BUILTIN_HINTS[id];
  return hint === undefined ? null : i18n._(hint);
}

export function categoryName(i18n: I18n, category: BuiltinObservationCategory): string {
  return i18n._(CATEGORY_NAMES[category]);
}

export function settingName(i18n: I18n, key: ObservationNumberKey): string {
  return i18n._(SETTING_NAMES[key]);
}

export function outputName(i18n: I18n, output: string): string {
  const name = OUTPUT_NAMES[output];
  return name === undefined ? output : i18n._(name);
}

export function candleFieldName(i18n: I18n, field: CandleField): string {
  return builtinName(i18n, `price.${field}`);
}

/**
 * 观察点的名字：定义里写了名字（AI / 模板起的）就用它；内置的按目录项 + 设置（`EMA (20)`、`Bollinger upper (20, 2)`），读的不是收盘价
 * 时补来源（`EMA (20) of High`），指定了币 / 周期时补在后面（`· BTC · 4h`）；自定义观察点用钉住副本里的名字。
 */
export function observationName(i18n: I18n, observation: ObservationSummary): string {
  switch (observation.source) {
    case "missing":
      return observation.id;
    case "custom":
      return observation.label ?? observation.name ?? observation.libraryId;
    case "builtin": {
      if (observation.label !== null) return observation.label;
      const base =
        observation.output === null
          ? builtinName(i18n, observation.entryId)
          : outputName(i18n, observation.output);
      const settings = Object.values(observation.settings).map((field) => numberText(field));
      const withSettings = settings.length === 0 ? base : `${base} (${settings.join(", ")})`;
      const input = observation.input?.observation;
      const sourceName =
        input?.source === "builtin" && input.entryId !== "price.close"
          ? observationName(i18n, input)
          : null;
      const named =
        sourceName === null
          ? withSettings
          : i18n._(
              msg({
                message: `${ph({ name: withSettings })} of ${ph({ source: sourceName })}`,
              }),
            );
      const selectors = [observation.coin, observation.interval].filter(
        (value): value is string => value !== null,
      );
      return selectors.length === 0 ? named : [named, ...selectors].join(" · ");
    }
  }
}
