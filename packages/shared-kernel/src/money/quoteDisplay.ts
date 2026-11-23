/**
 * quote 金额展示门 —— 按**意图**分四门，零可选参数（Shared Kernel）。
 *
 * 病灶是 API 形状不是某一处写错：rounding 曾是「可选参数 + FLOOR 默认值」，
 * 「这个数该往哪边舍」这个语义决策被降级成「每个 callsite 自己记得传」，
 * 编译期零保证、ESLint 拦不住、review 必漏（SIGLA-224 / 725 / 726 三次同一个模具）。
 *
 * 故四门全部**零可选参数**：不收 `roundingMode`、不收 options 对象、不收 intent 字面量开关。
 * 选错从「静默数值偏差」变成「读代码就看出语义不对」。
 *
 * | 门 | 方向 | 意图 |
 * | -- | -- | -- |
 * | {@link formatOfficialQuote} | HALF_UP | 镜像权威值（margin / PnL / notional / liq / 行情头 / 成交额 / 下单预览 Order Value · Margin Required） |
 * | {@link formatCapacityQuote} | FLOOR | 容量上限（available / withdrawable / max size） |
 * | {@link formatWireQuote} | FLOOR | 协议量化（真进 wire 或会被回填提交的值；现存 callsite：estimatedFee / 出入金 fee · net 待复核；outcome / prediction 见 ADR-0132 决策 2） |
 * | {@link formatInputQuote} | FLOOR | 输入回填（失焦规范化，返回可被 parse 读回的裸串） |
 *
 * 🔑 三个 FLOOR 门共享同一条不变量：**凡是会被用户提交回去的展示值，方向都不能向上**。
 * 输入门与容量门同向不是巧合——容量门 FLOOR 显示 `8.05`（实际 8.057）、用户手敲 `8.057`、
 * 输入门若 HALF_UP 回填成 `8.06` 就超出真实可用，提交吃 reject。
 * 只有镜像门因为不参与提交、纯只读对账，才能也必须取 HALF_UP。
 *
 * ⚠️ 判据是「这个数本身进不进 wire / 会不会被回填提交」，不是「它出现在下单面板上」：
 * 下单预览的 Order Value / Margin Required 是 px×sz 派生的只读预估，order action 的 wire 只有 `p` / `s`，
 * 故归镜像门（ADR-0132 Addendum，SIGLA-1093）。
 *
 * HALF_UP 这个方向是实测来的不是印象：官方 HL 前端全线 ROUND_HALF_UP，
 * 已否证 FLOOR / CEIL / HALF_EVEN / ROUND_DOWN / ROUND_UP，
 * 见 `docs/spikes/hl-display-rounding/FINDINGS.md`。
 *
 * ⚠️ 门只管 quote 金额。`formatPrice` / `formatSize` / tick / szDecimals 族是**领域不变量**，
 * 留在各 context 的 Market entity，不上浮 kernel（ADR-0102 四桶判据）。
 * 门也**不产出币名**——quote 币不恒是 USDC（mainnet 328 个 spot pair 里 17 个是 USDH / USDT0 / USDE），
 * 币名一律按市场读，不在此处兜底。
 *
 * 见 ADR-0132。
 */
import BigNumber from "bignumber.js";

import { withThousands } from "../number/numberFormat";
import { safeBN, type Numeric } from "./Money";

export { withThousands };

/**
 * quote 金额展示小数位，固定 2。
 *
 * 非 USDC 的 quote 币确实存在（USDH / USDT0 / USDE），但全部是 USD 稳定币，2dp 语义成立，
 * 故写死而不开参（ADR-0132 背景「quote 币不恒是 USDC」）。
 *
 * 导出供 quote 计价档的**键入期闸**复用（如 size 输入框切到 USDC 计价时）——⚠️ 这条精度是
 * Sigla 仿 HL 官方前端 UI 行为的一致性选择，**不是协议规则**：HL 协议的 `szDecimals` 只定义
 * base token 精度（见 [Tick and lot size](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size)），
 * quote 计价的输入最终按 price 换算回 base size 才受 `szDecimals` 约束。
 */
export const QUOTE_DISPLAY_DECIMALS = 2;

/** 镜像权威值：只读字段与权威源前端逐位一致。 */
export function formatOfficialQuote(value: Numeric): string {
  return withThousands(safeBN(value).toFixed(QUOTE_DISPLAY_DECIMALS, BigNumber.ROUND_HALF_UP));
}

/** 容量上限：永不夸大可用量（显示多于实际可用，用户点 Max 就吃 reject）。 */
export function formatCapacityQuote(value: Numeric): string {
  return withThousands(floorToQuoteDecimals(value));
}

/** 协议量化：真进 wire 或会被回填提交的数（px×sz 派生的下单预览不在此列，走镜像门）。 */
export function formatWireQuote(value: Numeric): string {
  return withThousands(floorToQuoteDecimals(value));
}

/**
 * 输入回填：失焦规范化，返回**不带千分位**的裸串（可被 `NumberField` 的 `parse` 读回不丢值）。
 *
 * 输入框聚焦 / 失焦都显示这个裸串，**不套 {@link withThousands}**——千分位只属于只读展示门
 * （ADR-0132 Amendment / SIGLA-1109，对齐官方 HL 输入框）。
 */
export function formatInputQuote(value: Numeric): string {
  return floorToQuoteDecimals(value);
}

/**
 * 正交装饰：带号（PnL）。正数加 `+`、负数保留已有的 `-`、零不加号。
 *
 * 不进门名——PnL 是「镜像权威值 + 符号装饰」，不是第五种意图。
 * 符号取自**原始值**而非格式化串：舍位后显示为零的极小正数仍带 `+`（与现行 `formatSignedUsd` 一致）。
 */
export function withQuoteSign(formatted: string, value: Numeric): string {
  return safeBN(value).isGreaterThan(0) ? `+${formatted}` : formatted;
}

/** 三个 FLOOR 门共用的舍位本体（不带千分位）。 */
function floorToQuoteDecimals(value: Numeric): string {
  return safeBN(value).toFixed(QUOTE_DISPLAY_DECIMALS, BigNumber.ROUND_FLOOR);
}
