import type BigNumber from "bignumber.js";

import { canonicalizeOutcomeSlug } from "@sigla/shared-kernel/server";

import {
  outcomeMultiplier,
  outcomeSideChance,
} from "../../domain/calculators/outcomeCardCalculators";
import {
  isOutcomeCoin,
  type OutcomeBrowseMarket,
  type OutcomeSlot,
} from "../../domain/entities/OutcomeQuestion";
import type { OutcomeSideMetadata } from "../../domain/value-objects/OutcomeSide";

export interface OutcomeNavigationTarget {
  readonly market: OutcomeBrowseMarket;
  readonly slot: OutcomeSlot;
  readonly side: OutcomeSideMetadata;
  readonly coin: string;
  /** 规范 OutcomeSlug（与官方逐字一致，ADR-0162）。 */
  readonly slug: string;
  readonly chance: BigNumber | undefined;
}

/** market 全部可经 URL 进入的 side：有已验证 side metadata 且有 slug。 */
function outcomeSideTargets(
  market: OutcomeBrowseMarket,
  includeSide: (side: OutcomeSideMetadata) => boolean,
): ReadonlyArray<OutcomeNavigationTarget> {
  return market.slots.flatMap((slot) =>
    (slot.sides ?? []).flatMap((side): ReadonlyArray<OutcomeNavigationTarget> => {
      const slug = slot.sideSlugs?.[side.binarySide];
      if (slug === undefined || !includeSide(side)) return [];
      return [
        {
          market,
          slot,
          side,
          coin: `#${side.token}`,
          slug,
          chance: outcomeSideChance(slot, side.binarySide),
        },
      ];
    }),
  );
}

/** browse 可导航目标：standalone 暴露两侧，question 的每个 slot 只暴露 side 0。 */
export function outcomeNavigationTargets(
  market: OutcomeBrowseMarket,
): ReadonlyArray<OutcomeNavigationTarget> {
  const isBinary = market.identity.kind === "standalone";
  return outcomeSideTargets(market, (side) => isBinary || side.binarySide === 0);
}

/**
 * market 的**全部**可导航 side（含 question 每个结果的 No 侧）：交易面切结果 / 侧用，
 * 区别于浏览列表只暴露 side 0 的 {@link outcomeNavigationTargets}。
 */
export function outcomeSideNavigationTargets(
  market: OutcomeBrowseMarket,
): ReadonlyArray<OutcomeNavigationTarget> {
  return outcomeSideTargets(market, () => true);
}

/**
 * URL slug → 目标 side（全部 side 都可解析，多档 question 的 side 1 不折叠到 side 0）。
 *
 * 输入先按官方 `aO` 归一（大小写 / 标点变体命中同一 slug）。slug 撞名时与官方同策略：outcome id
 * 大者胜（官方按 outcome id 升序建表、后写覆盖，FINDINGS §1.4）。解析不到 → undefined。
 */
export function findOutcomeNavigationTarget(
  markets: ReadonlyArray<OutcomeBrowseMarket>,
  slug: string,
): OutcomeNavigationTarget | undefined {
  const canonical = canonicalizeOutcomeSlug(slug);
  let found: OutcomeNavigationTarget | undefined;
  for (const market of markets) {
    for (const target of outcomeSideTargets(market, () => true)) {
      if (target.slug !== canonical) continue;
      if (found === undefined || target.slot.outcomeId > found.slot.outcomeId) found = target;
    }
  }
  return found;
}

export interface ResolvedOutcomeLocator {
  readonly target: OutcomeNavigationTarget;
  /** 规范定位串 = 规范 OutcomeSlug。 */
  readonly locator: string;
  /** 入参是否已是规范形；否 → 壳应 replace 到 {@link locator}。 */
  readonly isCanonical: boolean;
}

/**
 * outcome 定位串规范化（ADR-0180 §2）：OutcomeSlug（含大小写 / 标点变体）或 raw outcome coin
 *（`#<token>`，通知 / 旧链接）→ 目标 side + 规范 slug。查不到（含无 slug 的 side）→ `null`。
 */
export function resolveOutcomeLocator(
  raw: string,
  markets: ReadonlyArray<OutcomeBrowseMarket>,
): ResolvedOutcomeLocator | null {
  const value = raw.trim();
  const target = isOutcomeCoin(value)
    ? markets
        .flatMap((market) => outcomeSideTargets(market, () => true))
        .find((candidate) => candidate.coin === value)
    : findOutcomeNavigationTarget(markets, value);
  if (target === undefined) return null;
  return { target, locator: target.slug, isCanonical: raw === target.slug };
}

export interface OutcomeSideTarget extends OutcomeNavigationTarget {
  /** 隐含赔率 = 1 / 该侧概率；概率缺失或非正 → undefined。 */
  readonly multiplier: BigNumber | undefined;
}

/** market 的**全部**可导航 side（含 question 每个结果的 No 侧）+ 各侧隐含赔率：交易面切结果 / 侧用。 */
export function outcomeSideTradeTargets(
  market: OutcomeBrowseMarket,
): ReadonlyArray<OutcomeSideTarget> {
  return outcomeSideNavigationTargets(market).map((target) => ({
    ...target,
    multiplier: outcomeMultiplier(target.chance),
  }));
}
