import BigNumber from "bignumber.js";

import type { BacktestError } from "../engine/backtest";
import type { DeploymentEvent } from "../entities/deployment";
import type { StoredPosition } from "../ledger/ledgerSnapshot";
import type { OrderIntent } from "../signal/dsl";
import type { ArchiveCandle } from "../value-objects/marketData";
import type { LiveAccountFill, LiveAccountPosition } from "./account";
import type { LiveFloorStop } from "./floor";
import type { LiveLedgerSnapshot } from "./ledger";
import type { LivePlannedWrite } from "./planner";

/**
 * 结果不明的那笔写（SIGLA-2049）：Bot 发出去了但回不出结果（`cloid` 是它给的），或收盘那一步中途断了、跨根后分不清发没发
 *（`cloid` 为 null）。部署随即暂停；每分钟按 cloid 向 HL 查，查清前不能恢复。
 */
export interface LiveUnknownWrite {
  readonly write: LivePlannedWrite;
  readonly cloid: string | null;
  /** 发出去（或发现中断）的时刻。 */
  readonly time: number;
}

/** 提交前落盘本根计划；重入先续这个日志，不能重新求值或换幂等键。 */
export interface LiveBar {
  readonly candle: ArchiveCandle;
  readonly intents: readonly OrderIntent[];
  /** 离场单调整与反手声明按求值时的仓位分配，重入时可能已经执行了平仓。 */
  readonly positionAtSignal?: Pick<StoredPosition, "entryId" | "entryTime" | "direction"> | null;
  readonly intentIndex: number;
  readonly writes: readonly LivePlannedWrite[];
  readonly writeIndex: number;
  readonly nextSeq: number;
  readonly denied: boolean;
  readonly phase: "orders" | "exits" | "done";
  readonly error: BacktestError | null;
  /** 结果不明后保持停写，等待后续对账 / 暂停用例处理。 */
  readonly uncertain: boolean;
  /**
   * 开仓因 Bot 每分钟额度顺延、开始等的时刻（SIGLA-2342）：到点后先推进等着的部署（按开始等的先后），新到的排在后面。没顺延过缺省。
   */
  readonly deferredSince?: number;
}

export interface LiveState {
  readonly ledger: LiveLedgerSnapshot;
  readonly pending: LiveBar | null;
  /** 委托绑定的主账户地址：每分钟对账直接读 HL 用（SIGLA-2045）。旧快照缺省，首次对账时向 Bot 取一次补上。 */
  readonly master?: string;
  /** 资金费最近一次主动检查到哪个整点（每个整点只主动拉一次；晚入账的下次拉成交时随游标补上）。 */
  readonly fundingCheckedHour?: number;
  /**
   * 最近一次恢复的时刻（SIGLA-2047）：收盘不晚于它的根（恢复时归档还没收录、之后才补上的）只推进脚本状态、不下单，
   * 同启动时的 `barMode`。
   */
  readonly resumedAt?: number;
  /**
   * 交易所上的有符号仓位和账本对不上（SIGLA-2045）：第一次看到先不报（成交明细可能比仓位晚一步），下一分钟还对不上才记
   * `position_drift`，运行中的部署随即暂停（SIGLA-2048）；报过后每 5 分钟重新核对一次，对上了就清掉。报过的偏差没清掉之前，
   * 恢复要所有者二选一：按实际仓位继续，或停止。
   */
  readonly drift?: {
    readonly actual: string;
    readonly checkedAt: number;
    readonly reported: boolean;
  };
  /**
   * 当前仓位的保底止损（SIGLA-2270，`nextFloorStop`）：按哪一版仓位算的、保底价是多少；仓位没变就沿用，空仓为 null。旧快照
   * 缺省，下次挂离场单时算上。
   */
  readonly floorStop?: LiveFloorStop | null;
  /** 停止后补对账到点还没对上 HL 实收，已放弃（SIGLA-2322）：不再为这个部署醒来，那几笔留着暂记数。 */
  readonly afterStopGaveUp?: true;
  /**
   * 对账时本部署的单子解释不了的成交（所有者手动交易、别的工具，SIGLA-2048），按 HL 原样留着：所有者选「按实际仓位继续」时
   * 回放进账本；分钟对账时仓位和账本对上了就清掉（手动开了又平，和本部署无关）。
   */
  readonly manualFills?: readonly LiveAccountFill[];
  /** 收盘下单连续被拒的次数（SIGLA-2049，`nextRejectionCount`）：到 3 次暂停；缺省 0。 */
  readonly rejections?: number;
  /** 结果不明、还没查清的写（SIGLA-2049）：收盘下单不明后暂停时撤单也可能不明，所以可能不止一笔。 */
  readonly unknownWrites?: readonly LiveUnknownWrite[];
}

/**
 * 换版本时放弃还在排队的开仓（SIGLA-2342）：这根的计划是旧版本求值出来的，没发的不再发，这根照常收尾（下一次推进直接走完）。
 * 返回放弃的那笔开仓的信号 id；没在排队原样返回、为 null。
 */
export function abandonQueuedBar(state: LiveState): {
  readonly state: LiveState;
  readonly abandoned: string | null;
} {
  const { pending } = state;
  if (pending === null || pending.deferredSince === undefined) return { state, abandoned: null };
  return {
    state: { ...state, pending: { ...pending, phase: "done" } },
    abandoned: pending.writes[pending.writeIndex]?.intentId ?? null,
  };
}

/**
 * 空闲（SIGLA-2269，spec §11.5）：账本空仓、交易所上没有本部署的挂单（开仓单、离场单、待认领的仓位级止盈止损）、撤过的单
 * 已经核对过、没有没查清的写、收盘那一步走完了、也没有偏差。空闲时交易所上不会有本部署的成交要记，不做分钟对账，只在收盘求值
 * 之前对一次账。
 */
export function isLiveIdle(state: LiveState): boolean {
  const { ledger } = state;
  return (
    ledger.position === null &&
    ledger.orders.length === 0 &&
    !ledger.knownOrders.some((order) => order.awaitingFill !== undefined) &&
    ledger.unclaimedTpsl === undefined &&
    ledger.cancelsUnchecked === undefined &&
    (state.unknownWrites ?? []).length === 0 &&
    state.pending === null &&
    state.drift === undefined
  );
}

/**
 * 核对一次交易所上该币的仓位之后的偏差记录（SIGLA-2045 / 2048）：对上了就清掉；第一次看到先不报（成交明细可能晚一步），下一次
 * 还一样才报（记 `position_drift`，运行中的部署随即暂停）；报过的偏差没再变时，拉过成交明细才更新核对时刻。`immediate`：空闲
 * 部署的收盘对账（SIGLA-2269），账本上没有本部署的单子，对不上就不是成交晚到，直接报。
 */
export function nextDrift(
  drift: LiveState["drift"],
  /** 交易所上该币的仓位（有符号数量 + 开仓价）。 */
  actual: LiveAccountPosition,
  expected: BigNumber,
  now: number,
  check: { readonly pulled: boolean; readonly immediate?: boolean },
): { readonly drift: LiveState["drift"]; readonly reported: DeploymentEvent | null } {
  const size = new BigNumber(actual.size);
  if (size.eq(expected)) return { drift: undefined, reported: null };
  const seen = size.toFixed();
  if (drift?.actual !== seen && check.immediate !== true)
    return { drift: { actual: seen, checkedAt: now, reported: false }, reported: null };
  if (drift?.actual !== seen || !drift.reported)
    return {
      drift: { actual: seen, checkedAt: now, reported: true },
      reported: {
        kind: "position_drift",
        time: now,
        expected: expected.toFixed(),
        actual: seen,
        actualEntryPrice: actual.entryPrice,
      },
    };
  return { drift: check.pulled ? { ...drift, checkedAt: now } : drift, reported: null };
}
