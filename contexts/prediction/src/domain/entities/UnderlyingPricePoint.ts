/**
 * UnderlyingPricePoint — **标的资产**（BTC/USD 一类）价格曲线的一个采样点。见 ADR-0065 Addendum 9。
 *
 * 🔴 **绝不与 `PricePoint` 复用或互换**。两者形状相似、语义无关：
 *
 * | | `PricePoint` | `UnderlyingPricePoint` |
 * |---|---|---|
 * | 量 | 市场**隐含概率** ∈ 0..1 | 标的**价格**（USD，无上界） |
 * | 源 | CLOB `/prices-history`（Polymarket 自己的盘口） | Chainlink 行情（链下预言机） |
 * | 用途 | 「市场怎么定价」 | 「标的价怎么走」 |
 *
 * 混用不会报错，只会画出一条错的线——这是本仓「Up/Down ≠ Yes/No」同一母题的又一次复发
 * （详情页 not found、通用面丢卡已各发作一次）。
 *
 * `timestampMs` = unix **毫秒**（时间戳非金融值，留 number 作图轴用）；`price` 走 BigNumber。
 */
import BigNumber from "bignumber.js";

/** e18 定点：`full_accuracy_value` 的标度。 */
const E18 = new BigNumber(10).pow(18);

export interface UnderlyingPricePoint {
  /** unix 毫秒时间戳。 */
  readonly timestampMs: number;
  /** 该时刻的标的价格（USD）。 */
  readonly price: BigNumber;
}

/** 折算入参（**结构式**，不引 infrastructure 类型——同 `observedProbability` 的分层纪律）。 */
export interface UnderlyingPricePointInput {
  readonly timestampMs: number;
  /** e18 定点整数字符串；缺省 null（回填点恒缺）。 */
  readonly fullAccuracyValue: string | null;
  /** 有损浮点的字符串化；缺省 null。 */
  readonly value: string | null;
}

/**
 * 原始采样点 → 读模型点；两个来源都取不到有效数字 → `null`（调用方丢弃该点，不崩）。
 *
 * 🔴 **`fullAccuracyValue` 优先**（D10，金融算术硬规则）：`value` 落地即是有损 JS number
 * ——实测 `65519.04911` 对 `"65519049110000000000000"`，前者已丢尾数。只有回填点没有定点串时才退 `value`，
 * 那是**已知的精度分层**（种子点低精度），不是可以推广到实时点的许可。
 */
export function projectUnderlyingPricePoint(
  input: UnderlyingPricePointInput,
): UnderlyingPricePoint | null {
  if (input.fullAccuracyValue !== null) {
    const fixed = new BigNumber(input.fullAccuracyValue);
    // 防 `BigNumber("abc")` = NaN（用户/上游输入路径硬规则）。
    if (fixed.isFinite()) return { timestampMs: input.timestampMs, price: fixed.div(E18) };
  }
  if (input.value !== null) {
    const loose = new BigNumber(input.value);
    if (loose.isFinite()) return { timestampMs: input.timestampMs, price: loose };
  }
  return null;
}
