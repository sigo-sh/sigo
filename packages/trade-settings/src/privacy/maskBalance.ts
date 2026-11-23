// Hide Balances 掩码（ADR-0137）—— `hideBalances` 偏好的唯一打码出口，两壳同一枚字形
// （各屏各写各的字面量 = 同一功能在多处漂移：`****` / `••••••` 曾在 web 并存）。
//
// 🔒 辖域 = 全部「我有多少钱」类金额（账户权益 / 余额 / 持仓名义价值 / 保证金 / PnL / ROE / 成交额 /
// 手续费 / 资金费 / 充提金额）；价格 / 数量 / 杠杆倍数 / 账户风险率不经此函数。
//
// 调用点约束：遮数值时须同时中性化涨跌色，否则颜色仍把方向泄露出去。
// 「没数据」占位（`--` / `—`）不遮——遮成掩码会让用户分不清「藏起来了」和「没加载出来」，本函数自己守。

/** 隐私模式掩码字形。 */
export const BALANCE_MASK = "••••••";

/** 「没数据」占位：原样放行。 */
const NO_DATA_PLACEHOLDERS: ReadonlySet<string> = new Set(["--", "—", ""]);

/** `hidden` 为真且 `text` 真有值时换成 `BALANCE_MASK`，否则原样返回。 */
export function maskBalance(text: string, hidden: boolean): string {
  return hidden && !NO_DATA_PLACEHOLDERS.has(text) ? BALANCE_MASK : text;
}
