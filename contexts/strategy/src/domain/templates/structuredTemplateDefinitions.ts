import type { StructuredStrategyDefinition } from "../structured/definition";

export const STRUCTURED_TEMPLATE_DEFINITIONS = {
  "rsi-reversion-structured": {
    schemaVersion: 1,
    parameters: [
      { id: "length", title: "RSI length", kind: "int", defval: 14, minval: 2, maxval: 100 },
      { id: "oversold", title: "Oversold level", kind: "float", defval: 30, minval: 1, maxval: 50 },
      { id: "exit", title: "Exit level", kind: "float", defval: 50, minval: 10, maxval: 90 },
    ],
    observations: [
      { id: "close", label: "Close", kind: "price", field: "close" },
      {
        id: "rsi",
        label: "RSI",
        kind: "indicator",
        indicator: "rsi",
        source: { kind: "observation", id: "close" },
        length: { kind: "parameter", id: "length" },
      },
    ],
    rules: {
      entryExit: [
        {
          id: "buy-dip",
          name: "RSI crosses below oversold",
          condition: {
            kind: "cross",
            direction: "below",
            left: { kind: "observation", id: "rsi" },
            right: { kind: "parameter", id: "oversold" },
          },
          action: {
            kind: "open",
            direction: "long",
            entryId: "long",
            size: { kind: "percent_of_equity", value: 50 },
            reason: "RSI crossed below the oversold level",
          },
        },
        {
          id: "exit-recovery",
          name: "RSI crosses above the exit level",
          condition: {
            kind: "cross",
            direction: "above",
            left: { kind: "observation", id: "rsi" },
            right: { kind: "parameter", id: "exit" },
          },
          action: { kind: "close", entryId: "long", reason: "RSI recovered to the exit level" },
        },
      ],
    },
  },
  "ema-trend-structured": {
    schemaVersion: 1,
    parameters: [
      { id: "fast", title: "Fast EMA length", kind: "int", defval: 12, minval: 1, maxval: 200 },
      { id: "slow", title: "Slow EMA length", kind: "int", defval: 26, minval: 2, maxval: 400 },
    ],
    observations: [
      { id: "close", label: "Close", kind: "price", field: "close" },
      {
        id: "fast",
        label: "Fast EMA",
        kind: "indicator",
        indicator: "ema",
        source: { kind: "observation", id: "close" },
        length: { kind: "parameter", id: "fast" },
      },
      {
        id: "slow",
        label: "Slow EMA",
        kind: "indicator",
        indicator: "ema",
        source: { kind: "observation", id: "close" },
        length: { kind: "parameter", id: "slow" },
      },
    ],
    rules: {
      entryExit: [
        {
          id: "go-long",
          name: "Fast EMA crosses above slow EMA",
          condition: {
            kind: "cross",
            direction: "above",
            left: { kind: "observation", id: "fast" },
            right: { kind: "observation", id: "slow" },
          },
          action: {
            kind: "open",
            direction: "long",
            entryId: "long",
            reason: "Fast EMA crossed above slow EMA",
          },
        },
        {
          id: "go-short",
          name: "Fast EMA crosses below slow EMA",
          condition: {
            kind: "cross",
            direction: "below",
            left: { kind: "observation", id: "fast" },
            right: { kind: "observation", id: "slow" },
          },
          action: {
            kind: "open",
            direction: "short",
            entryId: "short",
            reason: "Fast EMA crossed below slow EMA",
          },
        },
      ],
    },
  },
  "channel-breakout-structured": {
    schemaVersion: 1,
    parameters: [
      {
        id: "entry",
        title: "Entry channel length",
        kind: "int",
        defval: 20,
        minval: 2,
        maxval: 500,
      },
      { id: "exit", title: "Exit channel length", kind: "int", defval: 10, minval: 2, maxval: 500 },
      { id: "stop", title: "Stop loss %", kind: "float", defval: 5, minval: 0.1, maxval: 50 },
    ],
    observations: [
      { id: "close", label: "Close", kind: "price", field: "close" },
      { id: "high", label: "High", kind: "price", field: "high" },
      { id: "low", label: "Low", kind: "price", field: "low" },
      {
        id: "channel-high",
        label: "Previous channel high",
        kind: "indicator",
        indicator: "highest",
        source: { kind: "observation", id: "high", barsAgo: 1 },
        length: { kind: "parameter", id: "entry" },
      },
      {
        id: "channel-low",
        label: "Previous channel low",
        kind: "indicator",
        indicator: "lowest",
        source: { kind: "observation", id: "low", barsAgo: 1 },
        length: { kind: "parameter", id: "exit" },
      },
    ],
    rules: {
      entryExit: [
        {
          id: "buy-breakout",
          name: "Close above the entry channel",
          condition: {
            kind: "compare",
            op: "gt",
            left: { kind: "observation", id: "close" },
            right: { kind: "observation", id: "channel-high" },
          },
          action: {
            kind: "open",
            direction: "long",
            entryId: "long",
            size: { kind: "percent_of_equity", value: 50 },
            reason: "Close broke above the entry channel high",
            exit: {
              id: "stop",
              stopLoss: {
                kind: "percent",
                value: { kind: "parameter", id: "stop" },
                reference: "signalClose",
              },
              reason: "Stop loss below the breakout",
            },
          },
        },
        {
          id: "exit-breakdown",
          name: "Close below the exit channel",
          condition: {
            kind: "compare",
            op: "lt",
            left: { kind: "observation", id: "close" },
            right: { kind: "observation", id: "channel-low" },
          },
          action: {
            kind: "close",
            entryId: "long",
            reason: "Close broke below the exit channel low",
          },
        },
      ],
    },
  },
} satisfies Record<string, StructuredStrategyDefinition>;
