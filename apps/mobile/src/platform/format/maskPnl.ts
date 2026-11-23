// Hide balances 掩码（ADR-0137）—— 跨屏共用：Portfolio 的 Today / Unrealized PnL、Trade 持仓卡的
// PnL/ROE/Position Value/Margin/Funding、Trade 下单区 Available（perps / spot）、Spot 余额面板、
// 首页 Total Equity 与持仓入口全是同一个共享偏好
// `@sigla/trade-settings` 的 `hideBalances` 的消费者，掩码字形必须同一枚
// （各屏各写各的字面量 = 同一功能在多处漂移）。
//
// 🔒 辖域 = 全部金额类数字（账户权益 / 余额 / 持仓名义价值 / 保证金 / PnL / ROE）；价格 / 数量 /
// 杠杆倍数 / 账户风险率不经此函数。
//
// 字形本体住 `@sigla/trade-settings` 的 `BALANCE_MASK`（两壳同一枚，SIGLA-1036）。
//
// 调用点两条约束：① 遮数值时须同时中性化涨跌色，否则颜色仍把方向泄露出去；
// ② 只遮**真有值**的那一格——`--` / `—` 是「没数据」，遮成掩码会让用户分不清「藏起来了」和「没加载出来」。
import { BALANCE_MASK } from "@sigla/trade-settings";

export const MASK_GLYPH = BALANCE_MASK;

export function maskBalance(text: string, hideBalances: boolean): string {
  return hideBalances ? MASK_GLYPH : text;
}
