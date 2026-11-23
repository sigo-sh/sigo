/**
 * 运行配置表单的取值与即时校验（SIGLA-1883 回测 / 启动表单、SIGLA-2053 开实盘设置步，两壳共用，经 `/shell`）：默认值、可选周期与
 * 费率档、开实盘设置步的校验。取值与判定留在 `domain/value-objects/runConfig` 与 `domain/calculators/liveStartInputs`（ADR-0009）。
 */
import { safeBN } from "@sigla/shared-kernel/server";

import {
  liveCapitalCheck,
  liveDrawdownInRange,
  type LiveCapitalLimits,
} from "../../domain/calculators/liveStartInputs";
import {
  DEFAULT_INITIAL_CAPITAL,
  DEFAULT_SLIPPAGE_BPS,
  HL_BASE_TAKER_FEE_RATE,
  HL_PERP_TAKER_FEE_TIERS,
  isDecimalString,
} from "../../domain/value-objects/runConfig";
import { TIMEFRAMES, type Timeframe } from "../../domain/value-objects/timeframe";

export interface RunConfigOptions {
  /** 默认初始资金（USDC，与模拟部署默认值一致）。 */
  readonly defaultInitialCapital: string;
  /** 默认滑点（bps）。 */
  readonly defaultSlippageBps: number;
  /** HL perp 基础档 taker 费率。 */
  readonly defaultFeeRate: string;
  /** HL perp 各档 taker 费率（「Fee tier」菜单）。 */
  readonly feeTiers: typeof HL_PERP_TAKER_FEE_TIERS;
  /** 可选的 K 线周期。 */
  readonly timeframes: readonly Timeframe[];
}

/** 回测 / 启动表单的默认值与可选项。 */
export const RUN_CONFIG_OPTIONS: RunConfigOptions = {
  defaultInitialCapital: DEFAULT_INITIAL_CAPITAL,
  defaultSlippageBps: DEFAULT_SLIPPAGE_BPS,
  defaultFeeRate: HL_BASE_TAKER_FEE_RATE,
  feeTiers: HL_PERP_TAKER_FEE_TIERS,
  timeframes: TIMEFRAMES,
};

export interface LiveStartInputCheck {
  /** 资金类检查；初始资金不是大于 0 的十进制数为 null。 */
  readonly funds: ReturnType<typeof liveCapitalCheck> | null;
  /** 回撤上限是十进制数且在 5%–90% 内。 */
  readonly drawdownInRange: boolean;
}

/** 开实盘设置步的即时校验：初始资金（余额 / 单笔 / 当日上限）与回撤上限。 */
export function liveStartInputCheck(
  capital: string,
  drawdown: string,
  leverage: number,
  limits: LiveCapitalLimits,
): LiveStartInputCheck {
  return {
    funds:
      isDecimalString(capital) && safeBN(capital).gt(0)
        ? liveCapitalCheck(capital, leverage, limits)
        : null,
    drawdownInRange: isDecimalString(drawdown) && liveDrawdownInRange(drawdown),
  };
}
