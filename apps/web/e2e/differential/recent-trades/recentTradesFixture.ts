import BigNumber from "bignumber.js";

import type { WsFrame } from "../../mocks/recordings";

export interface TradeFixtureRow {
  readonly coin: "BTC";
  readonly side: "A" | "B";
  readonly px: string;
  readonly sz: string;
  readonly hash: string;
  readonly time: number;
  readonly tid: number;
}

const BASE_TIME_MS = 1_785_024_240_000;

function trade(index: number): TradeFixtureRow {
  return {
    coin: "BTC",
    side: index % 2 === 0 ? "B" : "A",
    px: new BigNumber("64400").plus(index).toFixed(),
    sz: new BigNumber("0.00010").plus(new BigNumber(index).multipliedBy("0.00001")).toFixed(5),
    hash: `0x${index.toString(16).padStart(64, "0")}`,
    time: BASE_TIME_MS + index * 1_000,
    tid: 10_000 + index,
  };
}

/** HL trades 批次按旧 → 新排列；消费端按成交时间归并为最新在前。 */
export function buildInitialTrades(): readonly TradeFixtureRow[] {
  return Array.from({ length: 12 }, (_, index) => trade(index));
}

export function buildTradeUpdate(): TradeFixtureRow {
  return {
    ...trade(12),
    px: "64425",
    sz: "0.00077",
    tid: 20_000,
  };
}

export function toTradesFrame(trades: readonly TradeFixtureRow[]): WsFrame {
  return { channel: "trades", data: trades };
}
