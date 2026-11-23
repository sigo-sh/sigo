// 策略脚本卡片的线上形状（SIGLA-1876，ADR-0221 §6：带命名空间的 `kind`，只做加法）。零依赖：`.` 门的解码器与两壳读这份
// 类型；服务端出参 zod 在 `strategyTools.ts`，两边由类型断言对齐。卡片只带领域 ID 与照抄的展示字段（数字是账本层的十进制串，
// 壳不重算），不带 URL。

import type { StrategyBacktestSampleComparison } from "./strategyBacktestSample";

/**
 * 策略脚本可选的 K 线周期（同 strategy 的 `TIMEFRAMES`，spec §3；M3 起加 5m / 1m，spec §14.7）。bot 自持一份让 `.` 门零依赖
 *（做法同 `HL_CANDLE_INTERVALS`）；strategy 加周期时这里跟着加，旧壳遇到新周期按解码失败走兜底卡。
 */
export const STRATEGY_INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
export type StrategyInterval = (typeof STRATEGY_INTERVALS)[number];

/** 回测出错的位置：错误码 + 源码行列（与源码无关的错误行列为 null）。 */
export interface StrategyBacktestCardError {
  readonly code: string;
  readonly line: number | null;
  readonly column: number | null;
}

/**
 * `run_backtest` 的回测卡（基础版）：哪个策略的哪个版本、在什么市场与区间上跑，摘要指标 + 权益迷你线；失败时只有错误位置。
 * 完整报告（逐笔交易、多空分开统计…）在策略页（SIGLA-1881 / 1883），卡片暂不可点。
 */
export interface StrategyBacktestCard {
  readonly kind: "strategy.backtest";
  readonly backtestId: string;
  readonly strategyId: string;
  readonly strategyName: string;
  readonly versionNumber: number;
  readonly coin: string;
  readonly interval: StrategyInterval;
  readonly leverage: number;
  /** 实际用到的数据段：首根开盘 → 末根收盘（ISO 8601 UTC）。 */
  readonly from: string;
  readonly to: string;
  /** 数据段比请求的区间短（超出了可用数据）。 */
  readonly truncated: boolean;
  readonly status: "completed" | "failed";
  /** 以下摘要只在 completed 时有值（百分比 4 位小数，照抄报告）。 */
  readonly totalReturnPct: string | null;
  readonly maxDrawdownPct: string | null;
  readonly winRatePct: string | null;
  readonly tradeCount: number | null;
  readonly buyAndHoldReturnPct: string | null;
  readonly liquidations: number | null;
  readonly sampleComparison?: StrategyBacktestSampleComparison;
  /** 降采样后的权益（USDC 十进制串，时间升序，至多 60 点）：壳画迷你线。失败为空。 */
  readonly equity: readonly string[];
  readonly error: StrategyBacktestCardError | null;
}

/**
 * 模拟部署管理才有的失败码（SIGLA-1880）：建卡前就拒的（找不到 / 状态不允许 / 配额…）与批准后执行没做成的。与编写类共用的码
 * 不在此列；tool 错误码全集 `STRATEGY_TOOL_ERROR_CODES`（`strategyTools.ts`）由编写类的码加上这一组组成。
 */
export const STRATEGY_DEPLOYMENT_ERROR_CODES = [
  "deployment_not_found",
  "deployment_stopped",
  "deployment_already_paused",
  "version_already_deployed",
  "leverage_exceeds_market",
  "deployment_quota_exceeded",
  "no_market_data",
  "no_price",
  "script_failed",
  // 实盘（SIGLA-2056）：开实盘的检查 / 启动没过（原因另带）、停止时没平干净 / 开仓单没撤掉（部署照常运行）
  "live_start_blocked",
  "close_failed",
  "cancel_failed",
] as const;

/** 部署确认卡上可能出现的「没做成」原因：上面这组 + 与编写类共用的四个。 */
export const STRATEGY_DEPLOYMENT_FAILURE_CODES = [
  "invalid_input",
  "version_not_found",
  "unknown_market",
  "strategy_unavailable",
  ...STRATEGY_DEPLOYMENT_ERROR_CODES,
] as const;

/** 部署确认卡的动作（SIGLA-1880）：模拟与实盘共用，实盘没有换版本。 */
export const STRATEGY_DEPLOYMENT_ACTIONS = ["start", "pause", "stop", "switch_version"] as const;
export type StrategyDeploymentAction = (typeof STRATEGY_DEPLOYMENT_ACTIONS)[number];

/** 部署是模拟还是实盘（实盘 SIGLA-2056）。 */
export const STRATEGY_DEPLOYMENT_MODES = ["paper", "live"] as const;
export type StrategyDeploymentMode = (typeof STRATEGY_DEPLOYMENT_MODES)[number];

/** 停止实盘部署时仓位怎么处理（spec §11.6）：平仓并停止，或保留持仓交给所有者。 */
export const STRATEGY_STOP_POSITIONS = ["close", "keep"] as const;
export type StrategyStopPosition = (typeof STRATEGY_STOP_POSITIONS)[number];

/**
 * `strategy.deployment` 卡（基础版，SIGLA-1880；实盘 SIGLA-2056）：部署变更的确认卡快照。建审批那一刻从 strategy 读出来、存成审批的
 * `preview`，确认卡按它渲染，状态取该审批的回执（客户端读模型 `strategyDeploymentApprovalModel`）。批准后执行的是审批里存的
 * 意图，不是这份快照。数字照抄 strategy 的十进制串，壳不重算。
 */
export interface StrategyDeploymentCard {
  readonly kind: "strategy.deployment";
  readonly action: StrategyDeploymentAction;
  /** 模拟还是实盘（SIGLA-2056 起才有；旧卡没有这个字段，按模拟读）。 */
  readonly mode: StrategyDeploymentMode;
  /** 停止实盘部署时的仓位处理；其余为 null（旧卡没有，按 null 读）。 */
  readonly position: StrategyStopPosition | null;
  /** 只能在手机上批准（开实盘，spec §11.7）；旧卡没有，按 false 读。 */
  readonly confirmOnPhone: boolean;
  readonly strategyId: string;
  readonly strategyName: string;
  /** 启动：要部署的版本；其余：部署在跑的版本。 */
  readonly versionNumber: number;
  /** 换版本的目标版本号；其余为 null。 */
  readonly targetVersionNumber: number | null;
  readonly coin: string;
  readonly interval: StrategyInterval;
  readonly leverage: number;
  /** 模拟资金 / 实盘资金（USDC 十进制串）。 */
  readonly capital: string;
  /** 回撤上限（%，十进制串）；不设为 null。 */
  readonly maxDrawdownPct: string | null;
  /** 启动时还没有部署，为 null。 */
  readonly deploymentId: string | null;
  /** 建卡那一刻部署的状态；启动为 null。 */
  readonly status: "running" | "paused" | null;
  /** 建卡那一刻的权益（USDC 十进制串，按最近收盘价）；启动为 null。 */
  readonly equity: string | null;
  /**
   * 开实盘所用回测的样本偏少（SIGLA-2271，由 strategy 判定）时的数据段天数与交易笔数，壳据此提示「参考价值有限」，只提示不拦；
   * 其余卡与旧卡为 null。
   */
  readonly smallBacktest: { readonly days: number; readonly tradeCount: number } | null;
}
