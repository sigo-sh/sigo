/**
 * underlyingSeries — updown 标的价格曲线的**窗口推导 + 图轴域计算**（ADR-0065 Addendum 9，PRD D1/D2）。
 *
 * 纯函数、React-free（domain 铁律）。轴域用 number（几何量，非金融值——BigNumber 只管价格本身的算术，
 * 到了作图这一步已是「拿去算像素」的坐标，对照既有 `PricePoint.t` 的同款处置）。
 */
import type { UnderlyingPricePoint } from "../../entities/UnderlyingPricePoint";

/** 曲线点数上限：超出后从头部丢弃（1Hz 下 300 点 ≈ 5 分钟，够看且不让 SVG path 无限长）。 */
export const MAX_CURVE_POINTS = 300;

/** 横轴最小跨度（ms）：单点 / 冷启动时不至于把一个点画成满屏。 */
const MIN_X_SPAN_MS = 60_000;

/**
 * 各 cadence 的窗口长度（ms）。滚动档之外（weekly+）本面不画图，故不在此列。
 *
 * **本仓唯一一份**（PRD D4）：`seriesWindows` 的 Window slug codec 与射程判据都复用它，绝不复制第二份。
 * ⚠️ **daily 的 24h 在 DST 切换那两天是错的**（真实边界恒为 ET 12:00pm ⇒ 春秋各有一天 23h/25h，
 * 票 01 实测）。这个近似只够给「轴域跨度 / 起点回推」用；**daily 的兄弟窗必须走 ET 日历日加减**，
 * 见 `seriesWindows.windowSlugAt`——那里一次 24h 乘法都没有。
 */
export const CADENCE_DURATION_MS: Readonly<Record<string, number>> = {
  "5M": 5 * 60_000,
  "15M": 15 * 60_000,
  "1H": 60 * 60_000,
  "4h": 4 * 60 * 60_000,
  daily: 24 * 60 * 60_000,
};

/**
 * 窗口起点 = `endDate − cadence`。
 *
 * 🔴 **禁用 Gamma 的 `startDate`**（PRD D2）：实测 `btc-updown-5m-1784601600` 的
 * `startDate = 2026-07-20T02:47:30Z` 而 `endDate = 2026-07-21T02:45:00Z`——**差整整一天**。
 * 那个字段是**上架时刻**，不是窗口起点。`endDate − cadence` 与 slug 后缀的 epoch 逐秒吻合。
 *
 * `endDateIso` 非法 / cadence 未知 → `null`（调用方据此不建复合键、不画图，别拿 NaN 往下传）。
 */
export function windowStartMs(endDateIso: string | null, cadence: string | null): number | null {
  if (endDateIso === null || cadence === null) return null;
  const duration = CADENCE_DURATION_MS[cadence];
  if (duration === undefined) return null;
  const endMs = Date.parse(endDateIso);
  if (!Number.isFinite(endMs)) return null;
  return endMs - duration;
}

/**
 * feed 复合主键 = `symbol@窗口起点@窗口终点`。
 *
 * 窗口一换（用户翻到下一个 5m 盘）主键随之变 ⇒ `CoinFeed` 的 per-key store 天然给出**干净 buffer**，
 * 且旧 key 走既有 reset-on-idle 归位——**不手写 reset**（PRD D-H）。
 *
 * 终点也编进键里，是因为 feed 的 `open(key, store)` **只拿得到这个字符串**，而它需要知道窗口边界
 * 才能在到期后停止追加（见 `isWithinWindow`）。symbol 形态是 `btc/usd`，不含 `@` ⇒ 可安全分段。
 */
export function underlyingFeedKey(
  symbol: string,
  windowStartMs: number,
  windowEndMs: number,
): string {
  return `${symbol}@${windowStartMs}@${windowEndMs}`;
}

/** 复合主键 → 三段；形状不对 → `null`（feed 据此不接线，别拿 NaN 当窗口边界）。 */
export function parseUnderlyingFeedKey(
  key: string,
): { symbol: string; windowStartMs: number; windowEndMs: number } | null {
  const parts = key.split("@");
  if (parts.length !== 3) return null;
  const [symbol, start, end] = parts as [string, string, string];
  const windowStartMs = Number(start);
  const windowEndMs = Number(end);
  if (symbol === "" || !Number.isFinite(windowStartMs) || !Number.isFinite(windowEndMs))
    return null;
  return { symbol, windowStartMs, windowEndMs };
}

/**
 * 该采样点是否属于本窗口——**判据是帧自带的服务端时间戳，不是客户端时钟**。
 *
 * 这不与「生命周期判据取服务端信号」（PRD D4）冲突：这里回答的是「这一点在不在窗口的时间范围内」，
 * 是数据归属问题；「这一盘结没结算」是另一回事，由服务端 `completed` 回答（票 06）。
 * 到期后曲线自然停止生长 = **冻结**，buffer 不清空、不报错（US 17）。
 */
export function isWithinWindow(
  point: UnderlyingPricePoint,
  windowStartMs: number,
  windowEndMs: number,
): boolean {
  return point.timestampMs >= windowStartMs && point.timestampMs <= windowEndMs;
}

/**
 * 横轴域 `[min, max]`（ms）。
 *
 * 🔴 **随数据延展，不钉死整窗**（PRD D1，会话中被覆盖率数据推翻过一次）：60 秒回填占 5m 窗口 20%、
 * 15m 6.7%、1h 1.7%、1d **0.07%** ⇒ 钉死整窗会让 1d 页变成一条针；且曲线只占右侧 5% 时，
 * 视觉读出的是「数据大面积缺失」而非「时间还多」，与倒计时打架。剩余时间由倒计时表达。
 *
 * 下限 `MIN_X_SPAN_MS`：单点 / 空数据时给一个稳定跨度，避免除零与「一个点占满整屏」。
 */
export function underlyingXDomain(
  points: readonly UnderlyingPricePoint[],
): readonly [number, number] {
  const first = points[0];
  const last = points[points.length - 1];
  if (first === undefined || last === undefined) return [0, MIN_X_SPAN_MS];
  const span = last.timestampMs - first.timestampMs;
  if (span >= MIN_X_SPAN_MS) return [first.timestampMs, last.timestampMs];
  // 跨度不足下限 → 以末点为右端向左补足（新点进来时右端跟着走，视觉上是曲线从右侧生长）。
  return [last.timestampMs - MIN_X_SPAN_MS, last.timestampMs];
}

/**
 * 纵轴域 `[min, max]`。
 *
 * 🔴 **恒含 beat 价**（PRD D1 / US 7）——这一页的全部语义是「曲线在参考线上方还是下方」，
 * 参考线一旦出可视区，这个判断就做不了了。故 beat 价参与取值域，即使它远在数据区间之外。
 * （推论：官网那个 `Target` 越界指示器在我们这里**永不触发** ⇒ 不做，PRD D25。）
 *
 * 上下各留 `padRatio` 的余量，避免曲线贴边；数据与 beat 全缺 → `[0, 1]` 占位（调用方本就不该画）。
 */
export function underlyingYDomain(
  points: readonly UnderlyingPricePoint[],
  beatPrice: number | null,
  padRatio = 0.08,
): readonly [number, number] {
  const values = points.map((p) => p.price.toNumber());
  if (beatPrice !== null && Number.isFinite(beatPrice)) values.push(beatPrice);
  if (values.length === 0) return [0, 1];

  const min = Math.min(...values);
  const max = Math.max(...values);
  // 全等值（单点 / 平线）→ 以该值为中心撑开一个相对余量，否则 scale 退化成除零。
  if (min === max) {
    const pad = Math.abs(min) * padRatio || 1;
    return [min - pad, max + pad];
  }
  const pad = (max - min) * padRatio;
  return [min - pad, max + pad];
}

/**
 * 追加一点到曲线 buffer：**超上限从头部丢**，且**乱序的旧点直接丢弃**（不插队重排）。
 *
 * 时刻相同 → 用新点替换（同一秒的修正值，取后到的那份）。
 */
export function appendCurvePoint(
  points: readonly UnderlyingPricePoint[],
  next: UnderlyingPricePoint,
): readonly UnderlyingPricePoint[] {
  const last = points[points.length - 1];
  if (last !== undefined) {
    if (next.timestampMs < last.timestampMs) return points; // 迟到的旧点
    if (next.timestampMs === last.timestampMs) return [...points.slice(0, -1), next];
  }
  const appended = [...points, next];
  return appended.length > MAX_CURVE_POINTS
    ? appended.slice(appended.length - MAX_CURVE_POINTS)
    : appended;
}

/**
 * 「未开始」窗口用的**无界**范围——不按窗口过滤，直接看实时价流。
 *
 * 为什么需要它：`isWithinWindow` 是为「到期冻结」服务的，但同一条规则套在**未来窗口**上会把
 * 每一个实时点都判为「早于窗口起点」⇒ 曲线永远空，页面显示一个永远等不到数据的占位——
 * 而用户此时正需要看着现价决定要不要提前布局（US 14）。
 *
 * ⇒ 未开始态改用无界范围：曲线 = 最近的实时价流。窗口真正开始后 phase 翻 live、复合键随之变，
 * buffer 自动清空、从窗口起点重新累积（正是我们要的——开盘前的点不属于这一盘）。
 */
export const UNBOUNDED_WINDOW_START_MS = 0;
export const UNBOUNDED_WINDOW_END_MS = Number.MAX_SAFE_INTEGER;
