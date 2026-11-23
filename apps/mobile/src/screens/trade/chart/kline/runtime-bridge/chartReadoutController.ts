/**
 * OHLC 读数行的 RN 侧控制器（SIGLA-545）——与 study / drawing controller 同构：
 * 工厂函数 + `getSnapshot` / `subscribe`（供 `useSyncExternalStore`）+ `handleHostMessage`。
 *
 * 两条入口：
 * - candle：`NativeCandleBridge` 转发给 WebView 的每一根（snapshot + 实时）都在这里留一份，
 *   不额外向 HL 开第二条订阅；
 * - crosshair：WebView 只回传时间坐标，落到哪一根由本控制器决定。
 */
import { intervalToMs, type Candle, type CandleInterval } from "@sigla/shared-kernel";

import type { ChartHostMessage } from "../chartHostProtocol";
import { mergeCandles, selectReadoutCandle } from "./chartReadoutCandles";

export interface ChartReadoutState {
  /** 当前该展示的那一根；`undefined` = 还没有任何 bar（读数行印 `—`）。 */
  readonly candle: Candle | undefined;
  /** 是否正跟随 crosshair（松手后回落最新一根，即 false）。 */
  readonly isScrubbing: boolean;
}

export interface ChartReadoutController {
  readonly getSnapshot: () => ChartReadoutState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly handleHostMessage: (message: ChartHostMessage) => void;
  readonly recordCandles: (candles: ReadonlyArray<Candle>) => void;
  /** 切周期：清缓存 + 清 crosshair，避免上一周期的读数残留。 */
  readonly setInterval: (interval: CandleInterval | undefined) => void;
}

const EMPTY_STATE: ChartReadoutState = { candle: undefined, isScrubbing: false };

/**
 * TradingView 的时间坐标是 UNIX **秒**（UTC），HL candle 的 `t` 是毫秒。
 *
 * 用 UTC 那个字段是 vendor 明写的：v27 `CrossHairMovedEventParams.time` =
 * "The crosshair time coordinate represented with a UNIX timestamp in UTC"，
 * 另有 `userTime` 才是「按所选时区」的那份（charting_library.d.ts:4904 起）。
 * 取 `time` 因此不受 datafeed 的 `timezone` 设置影响。
 */
function toEpochMs(tvSeconds: number): number {
  return Math.round(tvSeconds * 1000);
}

export function createChartReadoutController(): ChartReadoutController {
  let state: ChartReadoutState = EMPTY_STATE;
  let interval: CandleInterval | undefined;
  let crosshairTimeMs: number | undefined;
  let candles: ReadonlyArray<Candle> = [];
  let trailingCandle: Candle | undefined;
  let trailingDisplayTimeMs: number | undefined;
  let host: { session: string; runtime: string } | undefined;
  const listeners = new Set<() => void>();

  // 只在**选中的那一根**或 scrub 态真变了才通知：scrub 期间未收盘那根每 tick 都在刷，
  // 但读数停在历史 bar 上，没必要把这些 tick 变成重渲染。
  const syncState = (): void => {
    // 只映射本票补线的落点，历史 raw 的时间选择沿用现有路径。
    const readoutTimeMs =
      trailingCandle !== undefined &&
      trailingDisplayTimeMs !== undefined &&
      crosshairTimeMs === trailingDisplayTimeMs
        ? trailingCandle.t
        : crosshairTimeMs;
    const rawCandle = selectReadoutCandle(candles, readoutTimeMs);
    const candle =
      trailingCandle !== undefined &&
      (crosshairTimeMs === undefined ||
        (trailingDisplayTimeMs === undefined
          ? readoutTimeMs !== undefined && readoutTimeMs >= trailingCandle.t
          : crosshairTimeMs === trailingDisplayTimeMs)) &&
      (rawCandle === undefined || rawCandle.t < trailingCandle.t)
        ? trailingCandle
        : rawCandle;
    const isScrubbing = crosshairTimeMs !== undefined;
    if (state.candle === candle && state.isScrubbing === isScrubbing) return;
    state = { candle, isScrubbing };
    for (const listener of listeners) listener();
  };

  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    recordCandles: (incoming) => {
      // 换周期后旧周期的 in-flight 快照还会回来一次，按 interval 挡掉。
      const accepted = incoming.filter((candle) => candle.i === interval);
      if (accepted.length === 0) return;
      candles = mergeCandles(candles, accepted);
      const trailingTime = trailingCandle?.t;
      if (trailingTime !== undefined && accepted.some((candle) => candle.t === trailingTime)) {
        trailingCandle = undefined;
      }
      syncState();
    },
    setInterval: (next) => {
      if (next === interval) return;
      interval = next;
      candles = [];
      trailingCandle = undefined;
      crosshairTimeMs = undefined;
      syncState();
    },
    handleHostMessage: (message) => {
      // WebView 重新加载 document（内容进程回收 / 加载重试）时 RN 组件不一定重挂，
      // 但那是一张全新的图：不放开 scrub 位置的话，读数会钉在用户从没在这张图上划过的
      // 历史 bar 上。study / drawing controller 也都在 chart-ready 上复位。
      if (message.type === "chart-ready") {
        if (host?.session !== message.session || host.runtime !== message.runtime) {
          trailingCandle = undefined;
        }
        host = message;
        crosshairTimeMs = undefined;
        syncState();
        return;
      }
      if (message.type === "chart-trailing-bar") {
        if (
          message.interval !== interval ||
          message.session !== host?.session ||
          message.runtime !== host?.runtime
        )
          return;
        const last = selectReadoutCandle(candles, message.time);
        if (last === undefined || last.t >= message.time) return;
        // 独立显示投影，保留 HL 字符串精度；原始缓存与 CandleFeed 均不写入合成 bar。
        trailingCandle = {
          ...last,
          t: message.time,
          T: message.time + intervalToMs(message.interval) - 1,
          o: last.c,
          h: last.c,
          l: last.c,
          v: "0",
          n: 0,
        };
        trailingDisplayTimeMs = message.displayTime;
        syncState();
        return;
      }
      if (message.type !== "chart-crosshair") return;
      if (
        host !== undefined &&
        (message.session !== host.session || message.runtime !== host.runtime)
      )
        return;
      crosshairTimeMs = message.time === null ? undefined : toEpochMs(message.time);
      syncState();
    },
  };
}
