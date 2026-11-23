import BigNumber from "bignumber.js";

import { bucketStart } from "../../../domain/archive/aggregation";
import type { Deployment, DeploymentEvent } from "../../../domain/entities/deployment";
import type { LiveOrderStatus } from "../../../domain/live/account";
import { unknownWriteOf } from "../../../domain/live/faults";
import type { LiveLedger, LiveOrder } from "../../../domain/live/ledger";
import { liveOpenBlockedUntil, withLiveOpenSpend } from "../../../domain/live/openBudget";
import { keyLiveActions, type LivePlannedAction } from "../../../domain/live/planner";
import { applyLiveReceipt } from "../../../domain/live/receipts";
import type { LiveUnknownWrite } from "../../../domain/live/state";
import type { LiveWriteOutcome, LiveWriteSource } from "../../../domain/live/write";
import type { DeploymentDeps } from "../deps";
import { submitLiveWrite, type LiveDeploymentDeps } from "../live/liveTrading";

type EntryStatus = { readonly order: LiveOrder; readonly status: LiveOrderStatus | null };

// 这些拒绝要等新信号、额度重置或政策变化，分钟对账不反复尝试开仓。
const REPLACEMENT_BLOCKED_REASONS: ReadonlySet<string> = new Set([
  "below_min_notional",
  "exceeds_order_notional",
  "exceeds_daily_notional",
  "deployment_order_notional",
  "daily_action_budget",
  "daily_loss_limit",
  "market_not_allowed",
  "leverage_above_limit",
  "per_trade_confirmation",
  "invalid_input",
]);

function replacementBlocked(outcome: LiveWriteOutcome): boolean {
  return outcome.status === "denied"
    ? outcome.reasons.some((reason) => REPLACEMENT_BLOCKED_REASONS.has(reason))
    : outcome.status === "rejected" && REPLACEMENT_BLOCKED_REASONS.has(outcome.reason);
}

export async function syncBreakoutEntries(input: {
  readonly deps: DeploymentDeps;
  readonly live: LiveDeploymentDeps;
  readonly deployment: Deployment;
  readonly ledger: LiveLedger;
  readonly entries: readonly EntryStatus[];
  readonly actual: BigNumber;
  readonly canOpen: boolean;
  readonly perMinuteActionLimit: number;
  readonly hasUnknownWrite: boolean;
  readonly now: number;
  readonly checkpoint: (events: DeploymentEvent[]) => void;
}): Promise<{
  readonly events: DeploymentEvent[];
  readonly unknown: LiveUnknownWrite | null;
  readonly corrected: boolean;
}> {
  const { deps, live, deployment, ledger, entries, actual, now } = input;
  const { coin, leverage } = deployment.config;
  const minute = bucketStart(now, "1m");
  const events: DeploymentEvent[] = [];
  let unknown: LiveUnknownWrite | null = null;
  async function submit(action: LivePlannedAction, seq: number, source: LiveWriteSource) {
    const [write] = keyLiveActions([action], {
      deploymentId: deployment.id,
      barOpenTime: minute,
      seq,
      source,
      coin,
      leverage,
      equity: ledger.equity(deployment.lastClose).toFixed(),
    });
    const outcome = await submitLiveWrite(live, write!.request);
    const cleanup =
      action.action.kind === "cancel" &&
      action.action.oids.some(
        (oid) => ledger.findOrder(oid)?.breakout?.replacementAbandoned === true,
      );
    const receipts = applyLiveReceipt(ledger, write!, outcome, now);
    // 改挂被拒已推送，后续撤单的结果保留在 live_write，避免每次重试重复推送。
    events.push(
      ...(cleanup ? receipts.filter(({ kind }) => kind !== "rejected_signal") : receipts),
    );
    unknown = unknownWriteOf(write!, outcome, now);
    return outcome;
  }

  const replaceable = new Set(
    entries.flatMap(({ order, status }) =>
      order.breakout?.placement !== undefined && (status === null || status.status === "open")
        ? [order.oid]
        : [],
    ),
  );
  const repair = ledger.breakoutRepair();
  let corrected = false;
  if (
    repair !== null &&
    ledger.snapshot().breakoutSync?.repair !== minute &&
    !input.hasUnknownWrite &&
    actual.eq(ledger.signedSize())
  ) {
    const outcome = await submit(
      {
        intentId: "breakout_repair",
        reason: "breakout_repair",
        action: { kind: "order", coin, ...repair, type: "ioc", limitPx: null, reduceOnly: true },
      },
      1,
      "breakout_sync",
    );
    ledger.markBreakoutSync("repair", minute);
    corrected = outcome.status === "filled" || outcome.status === "partially_filled";
    if (corrected) input.checkpoint(events.splice(0));
    if (unknown !== null) return { events, unknown, corrected };
  }

  if (deployment.status !== "running") return { events, unknown, corrected };
  const obsolete = new Set(ledger.breakoutEntriesToCancel(replaceable));
  if (input.canOpen && !input.hasUnknownWrite && actual.isZero() && ledger.signedSize().isZero()) {
    const resting = new Map(ledger.snapshot().orders.map((order) => [order.oid, order]));
    for (const { order: observed, status } of entries) {
      const order = resting.get(observed.oid);
      if (order === undefined || status?.status !== "open" || obsolete.has(order.oid)) continue;
      const { breakout, size } = order;
      if (
        breakout?.reversalSize === undefined ||
        breakout.placement === undefined ||
        size === undefined
      )
        continue;
      const openingSize = new BigNumber(size).minus(breakout.reversalSize);
      if (!openingSize.gt(0)) continue;
      const spends = deps.deployments.liveOpenSpends();
      if (liveOpenBlockedUntil(spends, now, input.perMinuteActionLimit) !== null) break;
      const outcome = await submit(
        {
          intentId: order.intentId,
          reason: "breakout_replacement",
          breakoutReplacement: { barOpenTime: breakout.barOpenTime, oid: order.oid },
          action: {
            kind: "order",
            coin,
            side: breakout.side,
            size: openingSize.toFixed(),
            reduceOnly: false,
            ...breakout.placement,
          },
        },
        order.oid,
        "breakout_replace",
      );
      if (outcome.status !== "denied")
        deps.deployments.saveLiveOpenSpends(
          withLiveOpenSpend(spends, { at: deps.now(), actions: 1 }),
        );
      if (unknown !== null) return { events, unknown, corrected };
      if (replacementBlocked(outcome)) {
        ledger.abandonBreakoutReplacement(order.oid);
        input.checkpoint(events.splice(0));
      }
      if (
        outcome.status === "resting" ||
        outcome.status === "filled" ||
        outcome.status === "partially_filled"
      )
        input.checkpoint(events.splice(0));
      if (ledger.hasAwaitingBreakoutFill()) break;
    }
  }

  const oids = ledger.breakoutEntriesToCancel(replaceable);
  if (oids.length > 0 && ledger.snapshot().breakoutSync?.cancel !== minute) {
    await submit(
      { intentId: "breakout_oco", reason: null, action: { kind: "cancel", coin, oids } },
      0,
      "breakout_sync",
    );
    ledger.markBreakoutSync("cancel", minute);
  }
  return { events, unknown, corrected };
}

/** HL 的 triggered 只证明触发，数量减少才证明有新成交。 */
export function hasNewBreakoutFill({ order, status }: EntryStatus): boolean {
  if ((order.breakout === undefined && order.trigger === undefined) || status === null)
    return false;
  if (status.status === "filled") return true;
  if (order.size === undefined || status.remainingSize === undefined) return false;
  const remaining = new BigNumber(status.remainingSize);
  return (
    remaining.gte(0) &&
    (status.status !== "triggered" || remaining.gt(0)) &&
    new BigNumber(order.size).minus(remaining).gt(order.filledSize ?? "0")
  );
}
