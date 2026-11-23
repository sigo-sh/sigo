/**
 * OHLC 读数行的 candle 缓存原语（SIGLA-545）——纯函数，无 React、无副作用。
 *
 * 缓存的是 HL 原始 `Candle`（OHLCV 全字符串），读数行据此格式化；TradingView 那份
 * `number` bar 只用于画图，不参与读数。
 */
import type { Candle } from "@sigla/shared-kernel";

/**
 * 缓存的最大 bar 数。TV 会随用户回拖不断翻页拉历史，缓存必须有上限；
 * 5000 根远超任何一屏的可见区间（默认视口 ~100 根），够 scrub 到任意已加载位置。
 *
 * 超限时从**最旧**一端裁——那正是历史翻页落地的地方，所以缓存满了以后再往回拖会出现
 * 「TV 画得出、我们没缓存」的区段。那种区段由 {@link selectReadoutCandle} 返回 `undefined`
 * （读数印 `—`），**不能**退回最旧那根冒充：把别的 bar 的价格说成十字线下那根，比空着更糟。
 */
export const MAX_CACHED_CANDLES = 5000;

/** `candles` 中最后一根 `t <= timeMs` 的下标；没有则 `-1`。要求 `candles` 按 `t` 升序。 */
function findFloorIndex(candles: ReadonlyArray<Candle>, timeMs: number): number {
  let low = 0;
  let high = candles.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (candles[mid].t <= timeMs) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}

/**
 * 把新到的一批 candle 并进升序缓存，返回**新数组**（同 `t` 以新值覆盖——未收盘那根每 tick
 * 都会重发），超出 `limit` 时从最旧一端裁。
 *
 * 走两路归并而不是逐根 `splice`：TV 一次翻页可能塞进上千根**更旧**的 bar，逐根插入是
 * O(N·M) 的元素搬运，且发生在 WebView `onMessage` 的同步路径上（会卡 UI 线程）。
 * 归并是 O(N+M)。`incoming` 不要求有序（快照有序，但实时那根可能乱序到达），故先自排一遍。
 */
export function mergeCandles(
  cache: ReadonlyArray<Candle>,
  incoming: ReadonlyArray<Candle>,
  limit: number = MAX_CACHED_CANDLES,
): ReadonlyArray<Candle> {
  if (incoming.length === 0) return cache;
  const sorted = [...incoming].sort((left, right) => left.t - right.t);
  const merged: Array<Candle> = [];
  let cacheIndex = 0;
  let incomingIndex = 0;

  const pushOrReplace = (candle: Candle): void => {
    const last = merged[merged.length - 1];
    if (last !== undefined && last.t === candle.t) merged[merged.length - 1] = candle;
    else merged.push(candle);
  };

  while (cacheIndex < cache.length || incomingIndex < sorted.length) {
    const fromCache = cache[cacheIndex];
    const fromIncoming = sorted[incomingIndex];
    // 同 `t` 时先放缓存那根、再让新值覆盖它，保证「后到的赢」。
    if (fromIncoming === undefined || (fromCache !== undefined && fromCache.t <= fromIncoming.t)) {
      pushOrReplace(fromCache);
      cacheIndex += 1;
      continue;
    }
    pushOrReplace(fromIncoming);
    incomingIndex += 1;
  }

  return merged.length > limit ? merged.slice(merged.length - limit) : merged;
}

/**
 * 读数行该显示哪一根：`crosshairTimeMs` 缺省（松手 / 从未 scrub）→ 最新一根；
 * 否则取 crosshair 落点所在那根（最后一根 `t <= crosshairTimeMs`）。
 *
 * 落点在缓存首根**之前**（TV 画得出但我们已裁掉，或首屏快照还没回来）→ `undefined`，
 * 读数印 `—`。空缓存同理（零 bar 守卫，SIGLA-82）。
 */
export function selectReadoutCandle(
  candles: ReadonlyArray<Candle>,
  crosshairTimeMs: number | undefined,
): Candle | undefined {
  if (candles.length === 0) return undefined;
  if (crosshairTimeMs === undefined) return candles[candles.length - 1];
  const index = findFloorIndex(candles, crosshairTimeMs);
  return index < 0 ? undefined : candles[index];
}
