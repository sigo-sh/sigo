/**
 * TradingView resolution → HL CandleInterval 映射（vendor 专属 glue）。
 *
 * 这层耦合 TradingView 的 resolution 字符串，不是领域中立原语（ADR-0008 Amendment），
 * 故留交易页装配层（apps/web/trade，ADR-0010 page glue），不进 shared-kernel。
 * HL 原生 candle 原语（`Candle` / `CandleInterval` / `intervalToMs`）在 `@sigla/shared-kernel`。
 *
 * 本前端 UI 暴露 HL 支持的完整 14 档周期。mapper 单向无歧义，未知输入抛 `RangeError`。
 */
import type { CandleInterval } from "@sigla/shared-kernel";

/** TradingView resolution 集合（覆盖 HL 支持的全部 candle interval）。 */
export const TV_SUPPORTED_RESOLUTIONS = [
  "1",
  "3",
  "5",
  "15",
  "30",
  "60",
  "120",
  "240",
  "480",
  "720",
  "1D",
  "3D",
  "1W",
  "1M",
] as const;

export type TradingViewResolution = (typeof TV_SUPPORTED_RESOLUTIONS)[number];

const TV_TO_HL: Readonly<Record<TradingViewResolution, CandleInterval>> = {
  "1": "1m",
  "3": "3m",
  "5": "5m",
  "15": "15m",
  "30": "30m",
  "60": "1h",
  "120": "2h",
  "240": "4h",
  "480": "8h",
  "720": "12h",
  "1D": "1d",
  "3D": "3d",
  "1W": "1w",
  "1M": "1M",
};

export function isTradingViewResolution(v: unknown): v is TradingViewResolution {
  return typeof v === "string" && (TV_SUPPORTED_RESOLUTIONS as ReadonlyArray<string>).includes(v);
}

/**
 * TV resolution → HL interval。
 * 未知值抛 `RangeError`（调用方在受控入口接住）。
 */
export function tvResolutionToHlInterval(res: string): CandleInterval {
  if (!isTradingViewResolution(res)) {
    throw new RangeError(`Unsupported TradingView resolution: ${res}`);
  }
  return TV_TO_HL[res];
}
