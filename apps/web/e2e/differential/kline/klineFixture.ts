import BigNumber from "bignumber.js";

import { load, type RecordedCandle, type WsFrame } from "../../mocks/recordings";

interface KlineRecording {
  readonly candles: Readonly<Record<string, ReadonlyArray<RecordedCandle>>>;
}

export type KlineInterval = "1h" | "15m";

export function loadLatestRecordedCandle(interval: KlineInterval): RecordedCandle {
  const recording = load<KlineRecording>("kline.json");
  const candle = recording?.candles[interval]?.at(-1);
  if (!candle) throw new Error(`FIXTURE_GAP: kline.json 缺少 ${interval} 最新 K 线`);
  return candle;
}

export function buildUpdatedCandle(candle: RecordedCandle): RecordedCandle {
  const close = new BigNumber(candle.c).plus("32");
  return {
    ...candle,
    c: close.toFixed(),
    h: BigNumber.maximum(candle.h, close.plus("8")).toFixed(),
    v: new BigNumber(candle.v).plus("0.22").toFixed(),
    n: candle.n + 7,
  };
}

export function buildStaleIntervalProbe(candle: RecordedCandle): RecordedCandle {
  return {
    ...candle,
    c: "60000",
    h: BigNumber.maximum(candle.h, "60000").toFixed(),
    l: BigNumber.minimum(candle.l, "60000").toFixed(),
  };
}

export function toCandleFrame(candle: RecordedCandle): WsFrame {
  return { channel: "candle", data: candle };
}
