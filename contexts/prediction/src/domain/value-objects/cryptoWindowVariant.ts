/**
 * cryptoWindowVariant — cadence → 官网 `crypto-price` 端点的 `variant` 参数（ADR-0065 Addendum 9）。
 *
 * 🔴 **这张表是实测硬编码的，且不规则** —— 15m 档是 **`fifteen`**，不是看起来更对称的 `fifteenminute`。
 *
 * 为什么这不只是「拼写细节」，而是**金融正确性**问题：实测该端点对**未知 variant 不报错**——
 *
 * | 请求 | 响应 |
 * |---|---|
 * | `variant=fifteen`（正确） | `{openPrice: 65869.34813, closePrice: null, completed: false, incomplete: true}` ← 直播态，自洽 |
 * | `variant=fifteenminute`（错） | `{openPrice: 65913, closePrice: 65922.86, completed: false, incomplete: true}` ← **另一组数**，且形状自相矛盾（有 closePrice 却 incomplete） |
 * | `variant=bogus`（乱填） | **HTTP 200**，不是 400 |
 *
 * ⇒ 写错 variant 的失败模式是「**静默返回看起来像数据的错数据**」，用户会照着一条错的
 * Price to Beat 参考线做交易判断。这与 Addendum 7 A-7.4 的 `/trades` 参数陷阱是同一类坑
 * （本域最危险的一类）。故：**枚举白名单，认不出一律 `null`，绝不猜、绝不回退默认值**。
 *
 * React-free（domain 层铁律）。
 */

/** cadence slug（`cryptoTaxonomy` 的形态）→ `variant`。**实测值，别按对称性「修正」**。 */
const VARIANT_BY_CADENCE: Readonly<Record<string, string>> = {
  "5M": "fiveminute",
  "15M": "fifteen", // 🔴 不是 `fifteenminute` —— 那个会静默返回另一组数
  "1H": "hourly",
  daily: "daily",
};

/** 代理侧的反向白名单：只有这几个 variant 允许转发（挡开放转发器 / SSRF）。 */
export const ALLOWED_WINDOW_VARIANTS: readonly string[] = Object.values(VARIANT_BY_CADENCE);

/** cadence → variant；认不出 → `null`（调用方不取数、显 `—`，**不回退默认值**）。 */
export function windowVariantForCadence(cadence: string | null): string | null {
  if (cadence === null) return null;
  return VARIANT_BY_CADENCE[cadence] ?? null;
}

/** 该 variant 是否在白名单内（代理入口校验用）。 */
export function isAllowedWindowVariant(variant: string): boolean {
  return ALLOWED_WINDOW_VARIANTS.includes(variant);
}
