// 收盘开仓按所有者排队（SIGLA-2342，spec §12 第 10 条 strategy 侧）：Bot 对策略的开仓类写照常算每分钟 action 额度
//（只减仓的写已豁免，SIGLA-2042）。strategy 自己记下所有者过去 60 秒发出去的开仓类写，额度用满就让这一笔等到腾出来再发。
// Bot 的口径（`tradingUsage.ts`）：只数提交时刻晚于 now − 60 秒的，被闸拒的不算（没提交）、HL 拒的照算。

import type { LiveWriteOutcome, LiveWriteRequest } from "./write";

/** 所有者发出去的开仓类写：发出的时刻与占几个 action。时刻与个数是计数，不是金融值。 */
export interface LiveOpenSpend {
  readonly at: number;
  readonly actions: number;
}

/** Bot 每分钟额度的滑动窗口。 */
const BOT_ACTION_WINDOW_MS = 60_000;

/** strategy 记的是 Bot 回执回来之后的时刻（不早于 Bot 记的提交时刻），两边时钟还可能差一点：腾出时刻多等 1 秒。 */
const RELEASE_MARGIN_MS = 1_000;

/** `at` 记的那笔滑出窗口、额度腾出来的时刻。 */
function releaseOf(at: number): number {
  return at + BOT_ACTION_WINDOW_MS + RELEASE_MARGIN_MS;
}

/** 按过去 60 秒的开仓类写，现在还能不能再发一个：能发 → null；用满了 → 最早腾出一个的时刻。 */
export function liveOpenBlockedUntil(
  spends: readonly LiveOpenSpend[],
  now: number,
  limit: number,
): number | null {
  const live = spends
    .filter((spend) => spend.at > now - BOT_ACTION_WINDOW_MS)
    .sort((a, b) => a.at - b.at);
  let used = live.reduce((sum, spend) => sum + spend.actions, 0);
  if (used < limit) return null;
  for (const spend of live) {
    used -= spend.actions;
    if (used < limit) return releaseOf(spend.at);
  }
  // 上限 < 1（Bot 不会给）：按现在起占满一个窗口
  return releaseOf(now);
}

/** 记下刚发出去的一笔开仓类写，顺手剔掉已滑出窗口的。 */
export function withLiveOpenSpend(
  spends: readonly LiveOpenSpend[],
  spend: LiveOpenSpend,
): LiveOpenSpend[] {
  return [...spends.filter((item) => item.at > spend.at - BOT_ACTION_WINDOW_MS), spend];
}

/**
 * Bot 只因每分钟额度拒了（占额度的是 strategy 看不到的 Bot 自己的写，不知道何时滑出窗口）：本地按「现在起占满一个窗口」记，
 * 这一笔和之后到的开仓都等满一个窗口，到点按开始等的先后发。
 */
export function withBotMinuteLimitReached(
  spends: readonly LiveOpenSpend[],
  now: number,
  limit: number,
): LiveOpenSpend[] {
  return withLiveOpenSpend(spends, { at: now, actions: limit });
}

/**
 * 同一时刻到点的部署按什么顺序推进（先到先发）：开仓在排队的排前面，按开始等的先后；其余保持原顺序。`waitingSince` 给出开始等的
 * 时刻，没在排队为 null。
 */
export function queuedFirst<T>(items: readonly T[], waitingSince: (item: T) => number | null): T[] {
  return items
    .map((item, order) => ({ item, order, since: waitingSince(item) }))
    .sort((a, b) => {
      if (a.since !== null && b.since !== null) return a.since - b.since || a.order - b.order;
      if (a.since !== null) return -1;
      if (b.since !== null) return 1;
      return a.order - b.order;
    })
    .map((entry) => entry.item);
}

/** Bot 每分钟额度的拒因（`writePolicyGate.ts`）。 */
const MINUTE_ACTION_LIMIT = "minute_action_limit";

/**
 * 这笔写占不占 Bot 的每分钟额度：只减仓的写（reduce-only 下单、撤单、仓位止盈止损 / 追踪止损）对策略来源豁免（SIGLA-2042），
 * 开仓与调杠杆照算。
 */
export function countsTowardBotMinuteLimit(action: LiveWriteRequest["action"]): boolean {
  switch (action.kind) {
    case "order":
      return !action.reduceOnly;
    case "set_leverage":
      return true;
    case "cancel":
    case "position_tpsl":
    case "trailing_stop":
      return false;
  }
}

/**
 * Bot 只因每分钟额度拒了这笔：多半是 Bot 自己的 Run / Routine 写占了额度（strategy 看不到）。按顺延处理：闸拒不建审批，同一个
 * 幂等键过一会儿重发会重新过闸。还有别的拒因的照常算被拒。
 */
export function isMinuteLimitDenial(outcome: LiveWriteOutcome): boolean {
  return (
    outcome.status === "denied" &&
    outcome.reasons.length > 0 &&
    outcome.reasons.every((reason) => reason === MINUTE_ACTION_LIMIT)
  );
}
