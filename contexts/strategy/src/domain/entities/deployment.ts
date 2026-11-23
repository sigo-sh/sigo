import BigNumber from "bignumber.js";

import type { EquityPoint } from "../calculators/backtestSummary";
import type { BacktestError } from "../engine/backtest";
import type { EngineSnapshot } from "../engine/session";
import { restorePosition, type LedgerSnapshot } from "../ledger/ledgerSnapshot";
import {
  openPositionAt,
  positionPnl,
  type ClosedTrade,
  type Fill,
  type OpenPositionSnapshot,
  type SkippedOrder,
} from "../ledger/records";
import type { LiveWriteOutcome, LiveWriteRequest } from "../live/write";
import type { RuleNotification } from "../signal/ruleNotifications";
import type { RunConfig } from "../value-objects/runConfig";
import type { EngineChange } from "../value-objects/versions";
import type { Provenance } from "./strategy";

// 模拟部署（spec §1 / §5，SIGLA-1877 / SIGLA-1879）：把一个版本 + 运行配置启动成用实时行情、模拟资金持续跑的部署。每根
// K 线收盘推进一步（引擎 `stepEngine`），两根之间的状态存成快照落在所有者 DO 里。运行方式在创建时固定。
// 生命周期：运行中 ⇄ 已暂停（用户暂停 / 连续出错 / 所有者休眠；暂停中只走账本）→ 已停止（用户停止 / 触到回撤上限 / 被强平）。

export type DeploymentMode = "paper" | "live";

export type DeploymentStatus = "running" | "paused" | "stopped";

/**
 * 为什么暂停：用户点的、连续 3 根求值出错、所有者 30 天没打开 App（模拟）；实盘还有仓位偏差（SIGLA-2048）、收盘下单连续
 * 3 次被拒、下单结果不明（SIGLA-2049）、委托离到期不到 24 小时还没续期、委托被撤销或已过期（SIGLA-2050）、所有者在 Bot 里拉下
 * kill switch（SIGLA-2051）。
 */
export type PauseReason =
  | "user"
  | "errors"
  | "dormant"
  | "drift"
  | "rejections"
  | "unknown"
  | "delegation_expiring"
  | "delegation_revoked"
  | "kill_switch";

/** 为什么停止：用户点的、触到回撤上限、被强平。 */
export type StopReason = "user" | "drawdown" | "liquidated";

export interface Deployment {
  readonly id: string;
  readonly mode: DeploymentMode;
  readonly scriptId: string;
  readonly versionId: string;
  readonly runConfigId: string;
  /** 启动时的运行配置（初始资金 = 本部署额度）。之后改运行配置不影响这个部署。 */
  readonly config: RunConfig;
  readonly status: DeploymentStatus;
  /** 暂停中才有。 */
  readonly pauseReason: PauseReason | null;
  /** 停止了才有。 */
  readonly stopReason: StopReason | null;
  /** 启动时刻：收盘不晚于它的 K 线只预热、不交易。 */
  readonly startedAt: number;
  readonly stoppedAt: number | null;
  /** 推进到的最后一根 K 线（开盘时刻）。 */
  readonly cursor: number;
  /** 最近收盘价；强平停止时取强平成交价（账户权益与未实现盈亏按它算）。 */
  readonly lastClose: string;
  /** 下一次该推进的时刻；停止 = null。 */
  readonly nextRunAt: number | null;
  /** 回撤上限（百分比，十进制字符串）：收盘权益比启动以来最高权益回撤到它就自动停止；null = 不设。 */
  readonly maxDrawdownPct: string | null;
  /** 启动以来最高的收盘权益（回撤的基准）。 */
  readonly peakEquity: string;
  /** 连续出错的根数（成功一根清零）。 */
  readonly consecutiveErrors: number;
  /** 静音：开平仓与出错不再推送（自动暂停 / 停止照常推送）。 */
  readonly muted: boolean;
  /** 上一次推进用的引擎版本：引擎升级后第一次推进时在部署上记一条变更。 */
  readonly engineVersion: string;
  /** 谁发起的（SIGLA-2187）：Bot 确认卡 / 所有者在策略页；旧记录为 null。启动时定下，之后不变。 */
  readonly provenance: Provenance | null;
}

/**
 * 部署上发生的事：成交、平掉的一笔交易、没成交的单子、某根求值出错（这根作废）；以及生命周期——暂停、恢复、换版本、停止、
 * 引擎升级（带这次升级的变更说明，部署页展示，spec §7）。
 */
export type DeploymentEvent =
  | RuleNotification
  | {
      readonly kind: "live_write";
      readonly time: number;
      readonly intentId: string;
      readonly request: LiveWriteRequest;
      readonly outcome: LiveWriteOutcome;
    }
  | {
      readonly kind: "partial_fill";
      readonly time: number;
      readonly intentId: string;
      readonly requestedSize: string;
      readonly filledSize: string;
    }
  | {
      readonly kind: "rejected_signal";
      readonly time: number;
      readonly intentId: string;
      readonly reasons: readonly string[];
    }
  | {
      readonly kind: "live_skipped";
      readonly time: number;
      readonly intentId: string;
      readonly reason: string;
    }
  /**
   * 这根的开仓因 Bot 每分钟 action 额度用满而顺延（SIGLA-2342）：`until` = 预计额度腾出来、再发的时刻。每根最多记一次（再顺延不重记）。
   */
  | {
      readonly kind: "live_deferred";
      readonly time: number;
      readonly intentId: string;
      readonly until: number;
    }
  | { readonly kind: "live_unknown"; readonly time: number; readonly cloid: string }
  /**
   * 结果不明的那笔查清了（SIGLA-2049）：`status` 照抄 HL `orderStatus`（`open`、`filled`、`canceled`…）；`missing` = 过了一分钟
   * HL 还不认识这个 cloid，算没到 HL；`unconfirmed` = 不是按 cloid 能查的写（撤单、仓位级止盈止损、中断时分不清发没发），
   * 交给分钟对账的仓位核对与离场单补挂。
   */
  | {
      readonly kind: "unknown_resolved";
      readonly time: number;
      readonly cloid: string | null;
      readonly status: string;
    }
  | { readonly kind: "stale_pending_bar"; readonly time: number; readonly barOpenTime: number }
  /**
   * 开盘在 `[from, to)` 内的 K 线缺数据。`waiting: true` 表示仍在等 `from` 那根（SIG-220），游标推进到 `from` 或更晚即解除。
   * 缺省表示已跨过去接着推进（SIG-206），这几根不求值、不撮合。
   */
  | {
      readonly kind: "bars_missing";
      readonly time: number;
      readonly from: number;
      readonly to: number;
      readonly waiting?: true;
    }
  /**
   * 下单回执当时没带实收手续费，对账时按 HL 成交明细补上（SIGLA-2045）：当时推出去的成交 / 交易记录里手续费是暂记数，
   * 展示每笔交易的净盈亏时按这里修正。
   */
  | {
      readonly kind: "fee_reconciled";
      readonly time: number;
      readonly intentId: string;
      readonly oid: number;
      readonly size: string;
      readonly hlFee: string;
      readonly builderFee: string;
    }
  /**
   * 实盘对完账后，交易所上该币的仓位仍和本部署的账本对不上（所有者手动交易、别的工具；SIGLA-2045 只发现，暂停与处理归
   * SIGLA-2048）。仓位用有符号数量（多正空负）。
   */
  | {
      readonly kind: "position_drift";
      readonly time: number;
      readonly expected: string;
      readonly actual: string;
      /**
       * 交易所上该仓位的开仓价（HL `entryPx`，空仓 null）：偏差 sheet 与部署记录的开仓价并排对比（SIGLA-2053）。SIGLA-2053
       * 之前记的事件没有这个字段。
       */
      readonly actualEntryPrice?: string | null;
    }
  /**
   * 仓位偏差记进了账本（SIGLA-2048）：所有者选了「按实际仓位继续」，或偏差中停止前对到交易所上本部署还剩的那份。能解释偏差的
   * 手动成交按 HL 价格记账（各记一条成交 / 交易），还对不上的直接对齐；账本仓位从 `from` 变成 `to`（有符号数量）。
   */
  | {
      readonly kind: "drift_settled";
      readonly time: number;
      readonly from: string;
      readonly to: string;
    }
  | { readonly kind: "fill"; readonly time: number; readonly fill: Fill }
  | { readonly kind: "trade"; readonly time: number; readonly trade: ClosedTrade }
  | { readonly kind: "skipped"; readonly time: number; readonly order: SkippedOrder }
  | { readonly kind: "error"; readonly time: number; readonly error: BacktestError }
  | { readonly kind: "paused"; readonly time: number; readonly reason: PauseReason }
  | { readonly kind: "resumed"; readonly time: number }
  | {
      readonly kind: "version_switched";
      readonly time: number;
      readonly from: string;
      readonly to: string;
    }
  | { readonly kind: "stopped"; readonly time: number; readonly reason: StopReason }
  | {
      readonly kind: "engine_upgraded";
      readonly time: number;
      readonly from: string;
      readonly to: string;
      readonly changes: readonly EngineChange[];
    };

/** 事件的全部种类（列事件时按种类筛，SIGLA-1976）。 */
export const DEPLOYMENT_EVENT_KINDS = [
  "live_write",
  "partial_fill",
  "rejected_signal",
  "live_skipped",
  "live_deferred",
  "live_unknown",
  "unknown_resolved",
  "stale_pending_bar",
  "bars_missing",
  "position_drift",
  "drift_settled",
  "fee_reconciled",
  "fill",
  "trade",
  "skipped",
  "rule_notification",
  "error",
  "paused",
  "resumed",
  "version_switched",
  "stopped",
  "engine_upgraded",
] as const satisfies readonly DeploymentEvent["kind"][];

// 🔒 完备性：新增事件种类而上面的列表漏改 → 编译期拦下。
type UnlistedEventKind = Exclude<DeploymentEvent["kind"], (typeof DEPLOYMENT_EVENT_KINDS)[number]>;
const EVENT_KINDS_COMPLETE: [UnlistedEventKind] extends [never] ? true : never = true;
void EVENT_KINDS_COMPLETE;

/** 部署变了要一并写下的东西（仓储在同一个事务里写完）。 */
export interface DeploymentChange {
  readonly snapshot: EngineSnapshot;
  /** 这次新发生的事件（按先后）。 */
  readonly events: readonly DeploymentEvent[];
  /** 新的权益点（交易的那根收盘、停止那一刻）；没有为 null。 */
  readonly equity: EquityPoint | null;
}

/** 部署的一次状态转换：新的部署 + 要写下的变化。 */
export interface DeploymentTransition {
  readonly deployment: Deployment;
  readonly change: DeploymentChange;
}

/** 一步的产出 → 按时间先后的事件：同一根里先成交、再平仓记录、再没成交的单子、最后是出错。 */
export function deploymentEvents(
  step: {
    readonly fills: readonly Fill[];
    readonly trades: readonly ClosedTrade[];
    readonly skippedOrders: readonly SkippedOrder[];
    readonly notifications?: readonly RuleNotification[];
  },
  error: BacktestError | null,
): DeploymentEvent[] {
  return [
    ...step.fills.map((fill) => ({ kind: "fill" as const, time: fill.time, fill })),
    ...step.trades.map((trade) => ({ kind: "trade" as const, time: trade.exitTime, trade })),
    ...step.skippedOrders.map((order) => ({ kind: "skipped" as const, time: order.time, order })),
    ...(step.notifications ?? []),
    ...(error === null || error.barTime === null
      ? []
      : [{ kind: "error" as const, time: error.barTime, error }]),
  ];
}

// —— 账户视图（查询接口用；派生在 domain，壳只做格式化）——

export interface DeploymentAccount {
  readonly cash: string;
  /** 现金 + 按最近收盘价计的未实现盈亏。 */
  readonly equity: string;
  readonly fees: { readonly hl: string; readonly builder: string };
  /** 累计资金费净收付（正 = 收到）。 */
  readonly funding: string;
  readonly position: OpenPositionSnapshot | null;
}

export function deploymentAccount(ledger: LedgerSnapshot, lastClose: string): DeploymentAccount {
  const mark = new BigNumber(lastClose);
  const position = ledger.position === null ? null : restorePosition(ledger.position);
  const unrealized = position === null ? new BigNumber(0) : positionPnl(position, mark);
  return {
    cash: ledger.cash,
    equity: new BigNumber(ledger.cash).plus(unrealized).toFixed(),
    fees: ledger.fees,
    funding: ledger.funding,
    position: position === null ? null : openPositionAt(position, mark),
  };
}
