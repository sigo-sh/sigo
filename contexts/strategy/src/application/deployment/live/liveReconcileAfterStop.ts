import {
  liveAfterStopDue,
  liveAfterStopExpired,
  liveAfterStopSince,
} from "../../../domain/deployment/schedule";
import type { Deployment } from "../../../domain/entities/deployment";
import { LiveLedger } from "../../../domain/live/ledger";
import { reconcileLiveFills, unmatchedReceiptOids } from "../../../domain/live/reconcile";
import type { DeploymentDeps } from "../deps";
import { masterOf, withLedger } from "./liveReconcile";

// 实盘部署停止后补一次对账（SIGLA-2322，spec §11.5「手续费修正」）：停止时市价平掉（或停止前刚成交）的那笔，回执手续费是暂记数，
// 要等 HL 成交明细才换成实收；停止后的部署不在活跃部署里、没有分钟对账。停止时账本里还有回执没对上实收，就从停止后的下一次
// 分钟对账起每分钟拉一次成交明细与资金费（各权重 20），对上就结束、不再为它醒来；停止满 5 分钟那一次还没对上就放弃，报一条
// `LiveReconcileAfterStopTimeout`（DO 记日志）并记下，不再为它醒来。
// 只认停止那一刻之前的成交与资金费：保留持仓停止时，之后所有者自己的交易、之后的资金费不归本部署。没对上的回执本身例外——
// HL 的成交时刻可能比 Worker 时钟晚几秒。停止前本部署别的单子晚到的成交（止盈止损、强平）照常记账。不判偏差、不判强平（已经
// 停了）、不发任何写、不推送。用户停止、回撤上限、被强平停止都走这里。

/** 停止后补对账到点还没对上（成交明细一直没到）：放弃，DO 记日志。 */
export class LiveReconcileAfterStopTimeout extends Error {
  override readonly name = "LiveReconcileAfterStopTimeout";
  constructor() {
    super("live fees were not reconciled after stop");
  }
}

/** 在 `at` 这一刻要不要为这个停止的实盘部署补对账：开了实盘开关，在补对账的时段里，还有回执没对上实收，没放弃过。 */
function needsReconcileAfterStop(
  deps: Pick<DeploymentDeps, "deployments" | "live">,
  deployment: Deployment,
  at: number,
): boolean {
  if (deps.live?.enabled !== true || deployment.mode !== "live" || deployment.stoppedAt === null)
    return false;
  if (!liveAfterStopDue(deployment.stoppedAt, at)) return false;
  const state = deps.deployments.snapshot(deployment.id)?.live;
  return (
    state !== undefined &&
    state.afterStopGaveUp !== true &&
    unmatchedReceiptOids(new LiveLedger(state.ledger)).size > 0
  );
}

/** 名下在 `at` 这一刻（缺省 = 现在）要补对账的停止的实盘部署；闹钟传下一次分钟对账的时刻。 */
export function liveDeploymentsToReconcileAfterStop(
  deps: Pick<DeploymentDeps, "deployments" | "live" | "now">,
  at: number = deps.now(),
): Deployment[] {
  return deps.deployments
    .listStoppedSince(liveAfterStopSince(at))
    .filter((deployment) => needsReconcileAfterStop(deps, deployment, at));
}

/** 补一次对账：对上的换成实收落库；停止已满放弃线还没对上就记下放弃并抛 `LiveReconcileAfterStopTimeout`。 */
export async function reconcileLiveAfterStop(
  deps: DeploymentDeps,
  deployment: Deployment,
): Promise<void> {
  const live = deps.live;
  const snapshot = deps.deployments.snapshot(deployment.id);
  const stoppedAt = deployment.stoppedAt;
  if (live === undefined || snapshot?.live === undefined || stoppedAt === null) return;
  const state = snapshot.live;
  const master = await masterOf(live, state);
  if (master === null) return;
  const ledger = new LiveLedger(state.ledger);
  const receipts = unmatchedReceiptOids(ledger);
  const { fillCursor, fundingCursor } = ledger.snapshot();
  const [fills, funding] = await Promise.all([
    live.accounts.fills(master, fillCursor?.time ?? deployment.startedAt),
    live.accounts.funding(master, (fundingCursor ?? deployment.startedAt) + 1),
  ]);
  // 停止后的手动成交、强平都归所有者，不攒、不判
  const { events } = reconcileLiveFills(ledger, {
    master,
    coin: deployment.config.coin,
    fills: fills.filter((fill) => fill.time <= stoppedAt || receipts.has(fill.oid)),
    funding: funding.filter((entry) => entry.time <= stoppedAt),
  });
  const gaveUp =
    unmatchedReceiptOids(ledger).size > 0 && liveAfterStopExpired(stoppedAt, deps.now());
  // 落库前重读部署：拉成交明细期间所有者改的静音等不被旧对象覆盖。只补账、不推送（停止已推过）
  deps.deployments.save(deps.deployments.get(deployment.id) ?? deployment, {
    snapshot: withLedger(snapshot, state, ledger, gaveUp ? { afterStopGaveUp: true } : {}),
    events,
    equity: null,
  });
  if (gaveUp) throw new LiveReconcileAfterStopTimeout();
}
