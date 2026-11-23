import BigNumber from "bignumber.js";

import type { LiveAccountFill } from "./account";

type FillStep = { readonly fill: LiveAccountFill; readonly from: string; readonly to: string };

/** HL 的 tid 是哈希，同币同毫秒优先按成交前后仓位衔接。 */
export function orderAccountFills(fills: readonly LiveAccountFill[]): LiveAccountFill[] {
  const byTime = new Map<number, LiveAccountFill[]>();
  for (const fill of fills) {
    const group = byTime.get(fill.time);
    if (group === undefined) byTime.set(fill.time, [fill]);
    else group.push(fill);
  }
  return [...byTime]
    .sort(([a], [b]) => a - b)
    .flatMap(([, group]) => {
      const atTime = group.sort((a, b) => a.tid - b.tid);
      return atTime.length < 2 ? atTime : (uniqueChain(atTime) ?? atTime);
    });
}

function uniqueChain(fills: readonly LiveAccountFill[]): LiveAccountFill[] | null {
  const outgoing = new Map<string, FillStep[]>();
  const balance = new Map<string, number>();
  for (const fill of fills) {
    const size = new BigNumber(fill.sz);
    if (fill.startPosition === undefined || !size.isFinite() || !size.gt(0)) return null;
    const start = new BigNumber(fill.startPosition);
    if (!start.isFinite()) return null;
    const from = start.toFixed();
    const to = (fill.side === "buy" ? start.plus(size) : start.minus(size)).toFixed();
    const steps = outgoing.get(from) ?? [];
    steps.push({ fill, from, to });
    outgoing.set(from, steps);
    balance.set(from, (balance.get(from) ?? 0) + 1);
    balance.set(to, (balance.get(to) ?? 0) - 1);
  }
  const starts = [...balance].filter(([, net]) => net === 1);
  const ends = [...balance].filter(([, net]) => net === -1);
  if (
    starts.length !== 1 ||
    ends.length !== 1 ||
    [...balance.values()].some((net) => Math.abs(net) > 1)
  )
    return null;

  // Hierholzer 分别取 tid 字典序的首尾两条完整路径。两者相同才有唯一执行顺序。
  const start = starts[0]![0];
  const first = trail(outgoing, start, false);
  if (first.length !== fills.length) return null;
  const last = trail(outgoing, start, true);
  return first.every((step, index) => step === last[index]) ? first.map(({ fill }) => fill) : null;
}

function trail(
  outgoing: ReadonlyMap<string, readonly FillStep[]>,
  start: string,
  descending: boolean,
): FillStep[] {
  const consumed = new Map<string, number>();
  const active: FillStep[] = [];
  const reversed: FillStep[] = [];
  let at = start;
  for (;;) {
    const edges = outgoing.get(at);
    const count = consumed.get(at) ?? 0;
    const step = edges?.[descending ? edges.length - count - 1 : count];
    if (step !== undefined) {
      consumed.set(at, count + 1);
      active.push(step);
      at = step.to;
    } else {
      const previous = active.pop();
      if (previous === undefined) return reversed.reverse();
      reversed.push(previous);
      at = previous.from;
    }
  }
}
