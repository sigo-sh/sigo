// 策略页（SIGLA-1881，稿 `web-strategies` / `web-strategy`）两个面共用的展示投影：收益着色与带号金额、部署状态、回测一行、
// 迷你权益曲线几何。数字全是 strategy 侧算好的十进制串，这里只做格式化与几何，不做业务派生。
import BigNumber from "bignumber.js";

import {
  formatOfficialQuote,
  formatRatioPercent,
  formatSignedPercent,
  safeBN,
  withQuoteSign,
  withThousands,
} from "@sigla/shared-kernel";
import type {
  BacktestRecord,
  Deployment,
  PauseReason,
  RunConfig,
  RunCurvePoint,
  TimeRange,
} from "@sigla/strategy";

/** 按正负着色（零为次要色）。 */
export function pnlTone(value: string): "text-long" | "text-short" | "text-muted-foreground" {
  const n = safeBN(value);
  return n.isGreaterThan(0)
    ? "text-long"
    : n.isLessThan(0)
      ? "text-short"
      : "text-muted-foreground";
}

/** 带号金额（2 位小数、千分位，零不带号）：PnL 一类。 */
export function signedQuote(value: string): string {
  return withQuoteSign(formatOfficialQuote(value), value);
}

/** 带号百分比（2 位小数，零记 +0.00%）。 */
export function signedPct(value: string): string {
  return `${formatSignedPercent(value, 2)}%`;
}

/** 运行配置的市场一行：「币 · 周期 · 杠杆」。 */
export function marketLabel(config: Pick<RunConfig, "coin" | "interval" | "leverage">): string {
  return `${config.coin} · ${config.interval} · ${config.leverage}x`;
}

/** 运行配置里的费率档：HL 档位表里找得到（`perpTakerFeeTierOf`）给「Tier n」，找不到给百分数。 */
export function feeTierLabel(
  rate: string,
  tier: number | null,
): { tier: number } | { pct: string } {
  return tier === null ? { pct: `${withThousands(formatRatioPercent(rate, 3))}%` } : { tier };
}

export type RunStatus =
  | { readonly kind: "running" }
  | { readonly kind: "paused"; readonly reason: PauseReason | null }
  | { readonly kind: "stopped" };

export function runStatus(deployment: Pick<Deployment, "status" | "pauseReason">): RunStatus {
  if (deployment.status === "running") return { kind: "running" };
  if (deployment.status === "paused") return { kind: "paused", reason: deployment.pauseReason };
  return { kind: "stopped" };
}

/** 回测记录的一行：完成的给收益与市场，失败的给错误码与源码位置。 */
export type BacktestLine =
  | {
      readonly kind: "completed";
      readonly returnPct: string;
      readonly coin: string;
      readonly interval: string;
      /** 回测请求的区间（跨度文案经 `backtestSpanOf`）。 */
      readonly range: TimeRange;
    }
  | {
      readonly kind: "failed";
      readonly code: string;
      readonly line: number | null;
      readonly column: number | null;
    };

export function backtestLine(record: BacktestRecord): BacktestLine {
  const { outcome } = record;
  if (outcome.status === "failed") {
    return {
      kind: "failed",
      code: outcome.error.code,
      line: outcome.error.location?.line ?? null,
      column: outcome.error.location?.column ?? null,
    };
  }
  return {
    kind: "completed",
    returnPct: outcome.result.summary.totalReturnPct,
    coin: record.config.coin,
    interval: record.config.interval,
    range: record.requestedRange,
  };
}

export interface SparklineGeometry {
  readonly width: number;
  readonly height: number;
}

/** 迷你权益曲线（稿 96×28）：`line` = 曲线的 path，`base` = 初始资金那条虚线的 path。 */
export interface EquitySparkline {
  readonly line: string;
  readonly base: string;
  /** 末点低于初始资金。 */
  readonly down: boolean;
}

const PAD = 2;

/**
 * 权益点 → path：值域含初始资金（虚线落在图里），上下各留 2px；不足两点画不出走势，返回 null。BigNumber 算比例，只在最后一步
 * 落到像素坐标（渲染几何，不是金融值）。
 */
export function equitySparkline(
  points: readonly Pick<RunCurvePoint, "equity">[],
  base: string,
  geometry: SparklineGeometry,
): EquitySparkline | null {
  if (points.length < 2) return null;
  const values = points.map((point) => safeBN(point.equity));
  const baseValue = safeBN(base);
  const min = BigNumber.min(baseValue, ...values);
  const max = BigNumber.max(baseValue, ...values);
  const span = max.minus(min);
  const usable = new BigNumber(geometry.height - PAD * 2);
  const y = (value: BigNumber) => {
    const ratio = span.isZero() ? new BigNumber(0.5) : value.minus(min).div(span);
    // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- SVG path 坐标是渲染几何，不是展示数字
    return usable.times(new BigNumber(1).minus(ratio)).plus(PAD).toNumber().toFixed(1);
  };
  const stepX = geometry.width / (values.length - 1);
  const line = values
    // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding, quote-format-gate/no-bare-tofixed-display -- 同上
    .map((value, index) => `${index === 0 ? "M" : "L"}${(index * stepX).toFixed(1)} ${y(value)}`)
    .join(" ");
  const last = values.at(-1) ?? baseValue;
  return { line, base: `M0 ${y(baseValue)} H${geometry.width}`, down: last.isLessThan(baseValue) };
}
