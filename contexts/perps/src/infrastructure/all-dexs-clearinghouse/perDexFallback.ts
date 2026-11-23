/**
 * perDexFallback —— `allDexsClearinghouseState` 断流时按 DEX 的 HTTP 兜底（ADR-0324 决定 3，SIG-65）。
 *
 * 文档没有一次查全部 DEX 的 info 请求：`clearinghouseState` 的 `dex`「Defaults to the empty string which
 * represents the first perp dex」，一次一个 DEX，权重 2
 * （https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals ·
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits）。
 * 故只轮询「主 DEX + 最后一帧里有持仓或资金的 DEX」，上限 {@link MAX_POLLED_DEXES} 个：5s 一次
 * ⇒ ≤ 10 × 2 × 12 = 240 权重 / 分钟，占 IP 预算 1200 的 20%。
 *
 * 本文件是纯规则：选哪些 DEX（{@link planDexPolls}）、各 DEX 结果怎么定新鲜度、HTTP 切片怎么按 DEX
 * 并进上一帧（{@link mergeDexSlices}）。发请求与落地时机归 feed（`allDexsClearinghouseFeed`）。
 */
import type { FeedFreshness } from "@sigla/shared-kernel";

import {
  isActiveDex,
  MAIN_DEX,
  type PerpsDexAccountRiskSlice,
} from "../../domain/entities/PerpsAccountRiskSlice";
import type { PerpsDexPositionsSlice } from "../../domain/entities/PerpsDexPositions";
import type { SdkAllDexsClearinghouseStates } from "./perpsDexAccountRiskFrames";
import type { SdkAllDexsClearinghouseStatesFull } from "./perpsDexPositionsFrames";

/** 单个 DEX 的 clearinghouse wire：风险 / 持仓两个解码器各读其中一份字段子集。 */
export type SdkPerpDexState = SdkAllDexsClearinghouseStatesFull[number][1] &
  SdkAllDexsClearinghouseStates[number][1];

/** 兜底同时轮询的 DEX 上限（含主 DEX）。 */
export const MAX_POLLED_DEXES = 10;

export interface DexPollPlan {
  /** 本轮要发 info 的 DEX，主 DEX（{@link MAIN_DEX}）恒在首位、恒轮询。 */
  readonly polled: ReadonlyArray<string>;
  /** 有持仓 / 资金但超出上限、本轮不查的 DEX：保持 `lost`。 */
  readonly overflow: ReadonlyArray<string>;
  /** 最后一帧里空账户的 DEX：不查，沿用最后一帧（`stale`）。 */
  readonly idle: ReadonlyArray<string>;
}

/**
 * 选本轮轮询的 DEX。冷启动（从没收到过帧，`risk === undefined`）只查主 DEX——其余 DEX 无从知道。
 * 排序：主 DEX → 有持仓的 DEX → 只有资金的 DEX（各自保持最后一帧的顺序），截断到上限。
 */
export function planDexPolls(
  risk: ReadonlyArray<PerpsDexAccountRiskSlice> | undefined,
  positions: ReadonlyArray<PerpsDexPositionsSlice> | undefined,
): DexPollPlan {
  if (risk === undefined) return { polled: [MAIN_DEX], overflow: [], idle: [] };

  const withPositions = new Set((positions ?? []).map((slice) => slice.dex));
  const others = risk.filter((slice) => slice.dex !== MAIN_DEX);
  const active = others.filter((slice) => isActiveDex(slice, withPositions));
  const ranked = [
    ...active.filter((slice) => withPositions.has(slice.dex)),
    ...active.filter((slice) => !withPositions.has(slice.dex)),
  ].map((slice) => slice.dex);
  const room = MAX_POLLED_DEXES - 1;

  return {
    polled: [MAIN_DEX, ...ranked.slice(0, room)],
    overflow: ranked.slice(room),
    idle: others.filter((slice) => !isActiveDex(slice, withPositions)).map((slice) => slice.dex),
  };
}

/**
 * 本轮兜底的逐 DEX 新鲜度：查到 = `fresh`，查失败 / 超上限 = `lost`，空账户 DEX 沿用最后一帧 = `stale`。
 * 表外的 DEX（冷启动时主 DEX 以外的全部）由读方按 `lost` 处理（见 `dexFreshnessOf`）。
 */
export function dexFreshnessAfterPoll(
  plan: DexPollPlan,
  settled: ReadonlySet<string>,
): ReadonlyMap<string, FeedFreshness> {
  const byDex = new Map<string, FeedFreshness>();
  for (const dex of plan.idle) byDex.set(dex, "stale");
  for (const dex of plan.overflow) byDex.set(dex, "lost");
  for (const dex of plan.polled) byDex.set(dex, settled.has(dex) ? "fresh" : "lost");
  return byDex;
}

/**
 * 把本轮查到的 DEX 切片按 DEX 并进上一帧：`settled` 里的 DEX 以 `next` 为准（`next` 里没有 ⇒ 删，
 * 如持仓已平），其余 DEX 原样沿用；上一帧没有的 DEX 追加在末尾。没有任何切片换身份 ⇒ 交回 `prev`
 * 本身，下游按身份判「要不要重算」（ADR-0129 决策 3）。
 */
export function mergeDexSlices<Slice extends { readonly dex: string }>(
  prev: ReadonlyArray<Slice>,
  settled: ReadonlySet<string>,
  next: ReadonlyArray<Slice>,
): ReadonlyArray<Slice> {
  const pending = new Map(next.map((slice) => [slice.dex, slice]));
  const merged: Slice[] = [];
  for (const slice of prev) {
    if (!settled.has(slice.dex)) {
      merged.push(slice);
      continue;
    }
    const replacement = pending.get(slice.dex);
    if (replacement !== undefined) {
      merged.push(replacement);
      pending.delete(slice.dex);
    }
  }
  merged.push(...pending.values());
  const unchanged =
    merged.length === prev.length && merged.every((slice, index) => slice === prev[index]);
  return unchanged ? prev : merged;
}
