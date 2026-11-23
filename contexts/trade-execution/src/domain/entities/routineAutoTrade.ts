import { TRADING_POLICY_BOUNDS } from "./tradingPolicy";

/**
 * Routine 自动下单授权：用户在 Routine 设置面显式打开并给预算（模型提的 Routine 恒不开）。预算自 `since` 起累计，改预算 / 重新
 * 打开即重新起算；只花策略放行（闸内自动执行）的单。所有者的闸照常生效——预算只会更严。
 */
export interface RoutineAutoTrade {
  /** 预算（USD，十进制串，`ROUTINE_AUTO_TRADE_BUDGET_BOUNDS` 内）。 */
  readonly budgetUsd: string;
  /** 预算起算时刻（ISO）。 */
  readonly since: string;
}

/** 预算上下限 = 所有者当日累计 notional 的平台上下限（下限即 HL $10 最小单）。 */
export const ROUTINE_AUTO_TRADE_BUDGET_BOUNDS = TRADING_POLICY_BOUNDS.dailyNotionalUsd;
