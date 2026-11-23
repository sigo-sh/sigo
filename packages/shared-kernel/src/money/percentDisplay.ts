/**
 * 无量纲值展示 —— quote 舍位闸的**出口**（Shared Kernel）。
 *
 * `quote-format-gate` 按语法匹配 `.toFixed(N)` / `.toFormat(N)`，判不出「这个数是不是钱」。
 * 实测 apps 侧 177 处 `toFixed(N)` 里约 21% 是百分比 / ROE / 资金费率 / 杠杆 / 权重等
 * **无量纲值**——禁了却不给出口，迁移永远到不了零命中。本函数就是那个出口。
 *
 * 与四门的两处刻意差异：
 *
 * - **`decimals` 必填**。ADR-0132 禁的是「可选参数 + 默认值把语义决策藏起来」，不是禁一切参数；
 *   百分比位数随场景真在变（资金费率 4 / 手续费率 3 / 涨跌幅 2 / 盘口占比 1 / 整数占比 0 都在用），
 *   且选错**不产生金钱偏差**，故必填显式传是正确形态。
 * - **方向恒 HALF_UP**。无量纲值不参与提交，不吃「凡会被用户提交回去的展示值方向都不能向上」
 *   那条不变量（见 {@link ./quoteDisplay}），故取纯展示的四舍五入。
 *
 * 输出是**裸串**：不带 `%`、不带千分位。单位由 callsite 决定（`%` / `x` / 无单位），
 * 千分位套正交装饰 `withThousands(...)`——同 ADR-0132 决策 4，分组是装饰不是门的内建。
 *
 * ⚠️ 入参是**已经是百分数的值**（`0.0125` 表示 0.0125%），不是比率。
 * 持有比率的 callsite 走 {@link formatRatioPercent}，不要自己 `.times(100)`（ADR-0331 §4）。
 *
 * 见 ADR-0132 决策 5。
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "./Money";

/** 无量纲值展示：位数必填，方向 HALF_UP，返回不带单位与千分位的裸串。 */
export function formatPercent(value: Numeric, decimals: number): string {
  return safeBN(value).toFixed(decimals, BigNumber.ROUND_HALF_UP);
}

/**
 * 比率 → 百分数展示：入参是比率（`0.0125` 表示 1.25%），内部 `safeBN(ratio).times(100)` 后同 {@link formatPercent}。
 *
 * `.times(100)` 是单位换算不是业务算术；壳里各写一遍等于每处都可能把已是百分数的值再乘一次（ADR-0331 §4）。
 * 非数值入参走 safeBN 守卫（NaN / 空串 / null → 0）；`Infinity` 原样保留，输出 `"Infinity"`（safeBN 不拦非有限值）。
 */
export function formatRatioPercent(ratio: Numeric, decimals: number): string {
  return formatPercent(safeBN(ratio).times(100), decimals);
}

/**
 * 比率 → 百分数**值**（BigNumber，不格式化）：`0.25` → `25`。给几何 / 样式 / 图表坐标这类不出文本的单位换算用；
 * 要出展示文本走 {@link formatRatioPercent}。壳里单位换算的唯一出口，不再各写 `.times(100)`（ADR-0331 §4）。
 */
export function ratioToPercent(ratio: Numeric): BigNumber {
  return safeBN(ratio).times(100);
}

/** 百分数 → 比率：`25` → `0.25`（{@link ratioToPercent} 的逆）。 */
export function percentToRatio(percent: Numeric): BigNumber {
  return safeBN(percent).div(100);
}

/**
 * 带符号展示：非负（含零）前缀 `+`，负值沿用 `toFixed` 自带的 `-`。
 * 跌涨幅 / ROE 等「正负都要看得见符号」的场景用它，别在 callsite 各自手拼一份
 * `isNegative() ? "" : "+"`（SIGLA-1288：Positions / Balances 两张表曾各写一遍，ROE 符号漂移）。
 *
 * 🔴 与 `withQuoteSign`（零不带号，`isGreaterThan(0)` 才 `+`）刻意不同：价格变动零是「无变化」，
 * ROE/涨跌幅零是「不亏不赚」仍按非负展示——两种零的产品语义不同，不是同一条规则的两份实现。
 *
 * 🔴 `isZero()` 必须先判：`0 除以负数` 这类运算会产出 BigNumber 的 `-0`，其 `isNegative()`
 * 恒真——先判负会把这种零也印成不带 `+` 的裸数字，违背本函数自己「零恒非负」的契约。
 */
export function formatSignedPercent(value: Numeric, decimals: number): string {
  const bn = safeBN(value);
  return `${!bn.isZero() && bn.isNegative() ? "" : "+"}${formatPercent(bn, decimals)}`;
}
