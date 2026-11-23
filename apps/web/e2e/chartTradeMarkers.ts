import type { IChartWidgetApi } from "@sigla/charting-library";

import type { InfoRequest } from "./mocks/fixtureRegistry";

/** 两个成交marker场景共用的密闭输入；真实vendor、异步150ms与窗口过滤保持一致。 */
export interface BarsMark {
  time: number;
  tickmark: number;
  text: string;
  label: string;
}
export interface VendorWindow extends Window {
  tradingViewApi?: { activeChart(): IChartWidgetApi };
  chartWidget?: {
    model(): { dataSources(): Array<{ name(): string; _marks?: Record<string, BarsMark> }> };
  };
}
export const anchor = Math.floor(Date.now() / 900_000) * 900_000 - 900_000;
export const raw = {
  coin: "ETH",
  oid: 62034283946,
  tid: 7,
  time: anchor + 60_000,
  px: "2613.0772",
  sz: "0.2",
  side: "B",
  dir: "Close Short",
  crossed: true,
  fee: "0",
  feeToken: "USDC",
  closedPnl: "0",
  hash: `0x${"a".repeat(64)}`,
  startPosition: "-0.2",
};
export const markerScene = {
  rows: [raw],
  requests: [] as Array<
    InfoRequest & { startTime: number; endTime: number; aggregateByTime: boolean }
  >,
};

export async function windowFills(input: InfoRequest): Promise<unknown> {
  const request = input as (typeof markerScene.requests)[number];
  markerScene.requests.push(request);
  // 网络边界保留真正异步，证明首轮 getMarks 会等查询完成。
  await new Promise((resolve) => setTimeout(resolve, 150));
  return markerScene.rows.filter(
    (row) => row.time >= request.startTime && row.time <= request.endTime,
  );
}
export function candles(input: InfoRequest): unknown {
  const { coin, interval, startTime = 0, endTime = Date.now() } = input.req ?? {};
  const periods: Record<string, number> = { "1h": 3600000, "15m": 900000, "1d": 86400000 };
  const step = periods[interval ?? ""];
  if (!step) throw new Error(`本场景缺少 candle fixture: ${interval}`);
  const end = Math.floor(endTime / step) * step;
  return Array.from({ length: 400 }, (_, index) => {
    const t = end - (399 - index) * step;
    return {
      t,
      T: t + step - 1,
      s: coin,
      i: interval,
      o: "2600",
      h: "2700",
      l: "2500",
      c: "2650",
      v: "10",
      n: 1,
    };
  }).filter((candle) => candle.t >= startTime && candle.t <= endTime);
}
