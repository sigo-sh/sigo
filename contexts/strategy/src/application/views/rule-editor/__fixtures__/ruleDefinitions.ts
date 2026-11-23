import type { StructuredStrategyDefinition } from "../../../../domain/structured/definition";
import { STRUCTURED_TEMPLATE_DEFINITIONS } from "../../../../domain/templates/structuredTemplateDefinitions";

// 规则编辑器（SIG-210 / SIG-212）的典型定义：三个结构化官方模板（SIG-207），加一份把全部动作种类都用上的定义——突破挂单 +
// 按风险定仓 + 分批止盈 + 追踪止损、signalClose 止损、加仓 / 减仓、跳过 / 只通知、停用的规则、离场单管理、自定义观察点。

const close = { kind: "observation", id: "close" } as const;
const parameter = (id: string) => ({ kind: "parameter", id }) as const;
const percent = (value: number | ReturnType<typeof parameter>) =>
  ({ kind: "percent", value }) as const;

export const TEMPLATE_DEFINITIONS: readonly (readonly [string, StructuredStrategyDefinition])[] =
  Object.entries(STRUCTURED_TEMPLATE_DEFINITIONS);

export const TREND_LIBRARY_ID = "lib-trend";

export const RICH_DEFINITION: StructuredStrategyDefinition = {
  schemaVersion: 1,
  parameters: [
    { id: "length", title: "RSI length", kind: "int", defval: 14, minval: 2, maxval: 100 },
    { id: "oversold", title: "Oversold level", kind: "float", defval: 30, minval: 1, maxval: 50 },
    { id: "overbought", title: "Overbought level", kind: "float", defval: 70.5 },
    { id: "stop", title: "Stop loss %", kind: "float", defval: 3, minval: 0.1, maxval: 50 },
    { id: "gain", title: "Gain to lock", kind: "float", defval: 2 },
    { id: "funding-cap", title: "Funding cap", kind: "float", defval: 0.0001 },
    { id: "eth-level", title: "ETH level", kind: "float", defval: 4000 },
    { id: "quiet-hour", title: "Quiet hour", kind: "int", defval: 22, minval: 0, maxval: 23 },
  ],
  observations: [
    { id: "close", label: "Close", kind: "price", field: "close" },
    { id: "high", kind: "price", field: "high" },
    {
      id: "rsi",
      label: "RSI",
      kind: "indicator",
      indicator: "rsi",
      source: close,
      length: parameter("length"),
    },
    {
      id: "channel",
      kind: "indicator",
      indicator: "highest",
      source: { kind: "observation", id: "high", barsAgo: 1 },
      length: 20,
    },
    {
      id: "eth",
      label: "ETH 1h close",
      kind: "price",
      field: "close",
      coin: "ETH",
      interval: "1h",
    },
    { id: "funding", kind: "funding", field: "rate" },
    { id: "gain", kind: "gainSinceEntry" },
    { id: "hour", kind: "candle", field: "utcHour" },
    {
      id: "trend",
      label: "Above average",
      kind: "custom",
      libraryId: TREND_LIBRARY_ID,
      revision: 2,
    },
  ],
  customObservations: [
    {
      libraryId: TREND_LIBRARY_ID,
      revision: 2,
      name: "Above average",
      description: "True when the close is above its 20-candle average.",
      output: "boolean",
      inputs: [],
      code: "const average = ta.sma(close, 20);\nreturn close.at(0) > average;",
    },
  ],
  rules: {
    entryExit: [
      {
        id: "quiet",
        name: "Stay out late",
        condition: {
          kind: "compare",
          op: "gte",
          left: { kind: "observation", id: "hour" },
          right: parameter("quiet-hour"),
        },
        action: { kind: "skip", notify: true },
      },
      {
        id: "breakout",
        name: "Break above the channel",
        condition: {
          kind: "and",
          conditions: [
            {
              kind: "cross",
              direction: "above",
              left: close,
              right: { kind: "observation", id: "channel" },
            },
            {
              kind: "not",
              condition: {
                kind: "compare",
                op: "gt",
                left: { kind: "observation", id: "funding" },
                right: parameter("funding-cap"),
              },
            },
          ],
        },
        action: {
          kind: "open",
          direction: "long",
          entryId: "breakout",
          size: { kind: "risk", value: 1 },
          triggerPrice: percent(0.5),
          limitPrice: percent(0.2),
          exit: {
            id: "breakout-exit",
            stopLoss: percent(parameter("stop")),
            takeProfitTiers: [
              { level: percent(3), qtyPercent: 50 },
              { level: { kind: "price", value: 150000 }, qtyPercent: 30 },
            ],
            trailingStop: { distance: percent(2), activationPrice: percent(4) },
            reason: "Breakout exits",
          },
          reason: "Close broke above the channel",
        },
      },
      {
        id: "dip",
        condition: {
          kind: "compare",
          op: "lt",
          left: { kind: "observation", id: "rsi" },
          right: parameter("oversold"),
        },
        action: {
          kind: "open",
          direction: "long",
          entryId: "dip",
          notify: true,
          size: { kind: "percent_of_equity", value: 20 },
          exit: {
            id: "dip-exit",
            stopLoss: { kind: "percent", value: 3, reference: "signalClose" },
            takeProfit: { kind: "price", value: 120000 },
          },
        },
      },
      {
        id: "add-dip",
        condition: {
          kind: "compare",
          op: "lt",
          left: { kind: "observation", id: "rsi", barsAgo: 1 },
          right: parameter("oversold"),
        },
        action: { kind: "add", entryId: "dip", size: { kind: "cash", value: 500 }, maxAdds: 2 },
      },
      {
        id: "trim",
        condition: {
          kind: "compare",
          op: "gte",
          left: { kind: "observation", id: "gain" },
          right: parameter("gain"),
        },
        action: { kind: "reduce", entryId: "dip", percent: 50, reason: "Take some off" },
      },
      {
        id: "eth-alert",
        condition: {
          kind: "or",
          conditions: [
            { kind: "true", observation: { kind: "observation", id: "trend" } },
            {
              kind: "cross",
              direction: "above",
              left: { kind: "observation", id: "eth" },
              right: parameter("eth-level"),
            },
          ],
        },
        action: { kind: "notify" },
      },
      {
        id: "exit-dip",
        name: "RSI recovered",
        enabled: false,
        condition: {
          kind: "compare",
          op: "gt",
          left: { kind: "observation", id: "rsi" },
          right: parameter("overbought"),
        },
        action: { kind: "close", entryId: "dip", reason: "RSI recovered" },
      },
    ],
    exitManagement: [
      {
        id: "lock",
        name: "Lock in gains",
        condition: {
          kind: "compare",
          op: "gte",
          left: { kind: "observation", id: "gain" },
          right: parameter("gain"),
        },
        action: { kind: "moveStop", to: { kind: "breakeven" } },
      },
      {
        id: "tighten",
        condition: {
          kind: "compare",
          op: "gte",
          left: { kind: "observation", id: "gain", barsAgo: 2 },
          right: parameter("gain"),
        },
        action: { kind: "moveStop", to: { kind: "percent", side: "profit", value: 1 } },
      },
    ],
  },
};

/** 离场单管理改止盈（含分批止盈的定义不许 `moveTakeProfit`，单列一份）。 */
export const TAKE_PROFIT_MANAGEMENT_DEFINITION: StructuredStrategyDefinition = {
  schemaVersion: 1,
  parameters: [],
  observations: [
    { id: "close", kind: "price", field: "close" },
    { id: "gain", kind: "gainSinceEntry" },
    { id: "sma", kind: "indicator", indicator: "sma", source: close, length: 50 },
  ],
  rules: {
    entryExit: [
      {
        id: "trend",
        condition: {
          kind: "cross",
          direction: "above",
          left: close,
          right: { kind: "observation", id: "sma" },
        },
        action: {
          kind: "open",
          direction: "short",
          entryId: "short",
          exit: { id: "x", takeProfit: percent(5) },
        },
      },
    ],
    exitManagement: [
      {
        id: "stretch",
        condition: {
          kind: "cross",
          direction: "below",
          left: close,
          right: { kind: "observation", id: "sma" },
        },
        action: { kind: "moveTakeProfit", to: percent(8) },
      },
      {
        id: "widen",
        enabled: false,
        condition: {
          kind: "cross",
          direction: "above",
          left: close,
          right: { kind: "observation", id: "sma" },
        },
        action: { kind: "moveStop", to: { kind: "percent", side: "loss", value: 2 } },
      },
    ],
  },
};
