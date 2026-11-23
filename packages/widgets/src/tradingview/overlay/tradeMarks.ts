/**
 * 成交标记的纯映射：中立 `ChartTradeMarker` → TradingView `Mark`（圆形 B/S）。
 * datafeed 的 `getMarks` 闭包按可见时间范围 [from,to]（秒）过滤后回调本函数结果。
 * 纯函数只做时间与展示映射；真实 vendor 接线由成交 marker E2E 验证。
 */
import type { Mark } from "@sigla/charting-library";
import { tvResolutionToHlInterval } from "@sigla/charting-library/datafeed";
import { intervalToMs } from "@sigla/shared-kernel";

import type { ChartTradeMarker } from "../types";

// 标记配色对齐蜡烛 up/down（widgetOptions）。
const GREEN = "#1ec490";
const RED = "#ee4f5b";

/** 按同一 HL candle interval 对齐 bar 起点；D/W/M 使用 UTC，展示时区不改协议时间。 */
export function toTradeMarks(markers: readonly ChartTradeMarker[], resolution: string): Mark[] {
  const period = intervalToMs(tvResolutionToHlInterval(resolution)) / 1000;
  return markers.map((m) => {
    const isBuy = m.side === "buy";
    return {
      id: m.id,
      time: Math.floor(m.time / period) * period,
      label: isBuy ? "B" : "S",
      text: m.text,
      color: { border: isBuy ? GREEN : RED, background: isBuy ? GREEN : RED },
      labelFontColor: "#ffffff",
      minSize: 14,
    };
  });
}
