/**
 * underlyingChartFormat — 标的价单线图专属的**纯格式化**（派生已在 `@sigla/prediction` domain 完成）。
 *
 * 与 `probabilityChartFormat` 刻意分开（两图本就不共用，ADR-0065 A-9 / PRD D23）：概率轴恒为整数百分点、
 * 时间跨度恒为小时~月；价格轴要跨 6 个数量级（BTC 6 万 ~ DOGE 0.07）且时间跨度可能只有几十秒。
 *
 * ⚠️ `Intl.DateTimeFormat` 一律**模块级建一次**：轴刻度每次重渲逐个 tick 调（react-doctor js-hoist-intl）。
 * 入参恒 `undefined` locale（取运行时默认），故提到模块级不改变行为。
 */
import type BigNumber from "bignumber.js";

import { withThousands } from "@sigla/shared-kernel";

/** 挡住 `Math.log10` 在整十次幂上落到 `-3.0000000000000004` 那侧的浮点误差。 */
const LOG_EPSILON = 1e-9;

/**
 * Y 轴刻度小数位——按**步长**推，不按量级。
 *
 * 🔴 不能复用 `formatUnderlyingPrice` 的量级分档（`<1 ? 4 : 2`）：BTC 步长 50 时它给每格拖两位
 * `$64,150.00` 噪声（官方形态是零小数 `$64,150`），而 DOGE 步长 0.0002 时 4 位刚好卡在边界。
 * 步长 = 相邻刻度差 ⇒ 它才是「需要几位才能区分相邻刻度」的唯一判据。
 *
 * 🔴 不用 `new BigNumber(step).decimalPlaces()`：d3 的刻度值带浮点尾巴（`0.19999999999999998`），
 * 十进制位数会算出 17 位；`log10` 只看量级，对尾巴免疫。`+ EPSILON` 同理——挡住
 * `log10(0.001)` 落在 `-3.0000000000000004` 那侧时多吐一位小数。
 *
 * 刻度不足两个（域退化）→ 回落到整域跨度当步长。
 */
export function axisDecimalsForTicks(ticks: readonly number[], domainSpan: number): number {
  const [first, second] = ticks;
  const step = first !== undefined && second !== undefined ? second - first : domainSpan;
  if (!Number.isFinite(step) || step <= 0) return 0;
  return Math.max(0, -Math.floor(Math.log10(step) + LOG_EPSILON));
}

/**
 * Y 轴刻度标签：`$64,150` / `$0.0725`（官方形态 `$` + 千分位 + 小数位由步长决定）。
 *
 * 舍入只发生在这里（`toFormat`）——刻度是**标尺不是结算值**，不进下单 / PnL / 结算路径。
 */
export function formatAxisUnderlyingPrice(price: BigNumber, decimals: number): string {
  return `$${withThousands(price.toFixed(decimals))}`;
}

/**
 * 刻度标签字宽估值（px）：10.5px 的数字字形实测 ≈5.6px/字符（`$64,480` 38px / `$0.070210` 50px），
 * 取 6.2 留余量。SVG 里量不到真实字宽（要 `getComputedTextLength`，那是渲染后的事），故用估值。
 */
const TICK_CHAR_WIDTH = 6.2;

/** 标签与图区之间的缝（= `AxisRight` 的 `dx`），右侧再留同宽的安全边。 */
const TICK_LABEL_GAP = 4;

/**
 * 右侧刻度带宽度——**由最长标签算出，不是钉死的常数**。
 *
 * 🔴 钉死会裁字（实测否掉了本票原方案的 `right: 60`）：DOGE 在步长 5e-6 时刻度是 `$0.070210`
 * （9 字符 ≈50px），60px 带宽扣掉缝只剩 48px，末位数字被 SVG 的 `overflow: hidden` 削掉一竖。
 * 而那 6 位小数**本身是对的**——DOGE 的波动就发生在第 6 位，砍位数等于砍掉唯一的信息
 * ⇒ 只能让带宽跟着内容走。位数无上界（越平的窗步长越小），故也不存在「够大的常数」。
 *
 * 下限取概率图的 `MARGIN.right`：短标签（`$152`）时不让价格图的绘图区比概率图更宽，
 * 否则 Price↔Prob 切换会看到曲线区忽宽忽窄。
 */
export function axisGutterWidth(labels: readonly string[], minWidth: number): number {
  const maxChars = labels.reduce((longest, label) => Math.max(longest, label.length), 0);
  return Math.max(minWidth, TICK_LABEL_GAP * 2 + Math.ceil(maxChars * TICK_CHAR_WIDTH));
}

/**
 * X 轴刻度的横向对齐：默认居中，**最靠左那个改左对齐**。
 *
 * 🔴 实测：图区左边只有 `MARGIN.left` = 4px，而 5m 窗刚开盘时 d3 的第一个时间刻度正好落在 x≈0，
 * `middle` 会让半个标签（`18:19:00` 约 41px）溢出 SVG 左缘被裁，读成 `19:00`（连续三次刷新 100% 复现）。
 * 只动真的会越界的那一个，不整排偏移。
 */
export function tickTextAnchor(x: number, label: string, leftBudget: number): "start" | "middle" {
  return x + leftBudget < (label.length * TICK_CHAR_WIDTH) / 2 ? "start" : "middle";
}

/** 跨度 < 10 分钟 → 刻度带秒。 */
const SECOND_SPAN_MS = 10 * 60 * 1000;

const hourMinuteSecondFormat = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const hourMinuteFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

/**
 * X 轴刻度格式化器：`15:40:05`（短跨度）或 `15:40`（长跨度）——按时间跨度选粒度。
 *
 * 🔴 不能复用概率图的 `makeTimeTickFormatter`：它最细只到 `HH:mm`，而本图横轴**随数据延展**
 * （`underlyingXDomain`，下限 60s）⇒ 5m 窗刚开盘时跨度只有 60~300 秒，不带秒会把每个刻度
 * 都印成同一个 `15:40`。上限侧（daily 档最多跨 24h）`HH:mm` 够用，故只要两档。
 */
export function makeUnderlyingTimeTickFormatter(spanMs: number): (date: Date) => string {
  if (spanMs < SECOND_SPAN_MS) return (date) => hourMinuteSecondFormat.format(date);
  return (date) => hourMinuteFormat.format(date);
}
