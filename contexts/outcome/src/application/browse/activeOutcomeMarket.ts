import type BigNumber from "bignumber.js";

import {
  OUTCOME_MIN_NOTIONAL,
  OUTCOME_SZ_DECIMALS,
  OutcomeMarket,
} from "../../domain/entities/OutcomeMarket";
import type { OutcomeBrowseMarket, OutcomeSlot } from "../../domain/entities/OutcomeQuestion";
import type { OutcomeSide } from "../../domain/value-objects/OutcomeSide";
import { resolveOutcomeLocator, type OutcomeNavigationTarget } from "./outcomeNavigation";

export interface ActiveOutcomeMarket {
  readonly browseMarket: OutcomeBrowseMarket;
  readonly slot: OutcomeSlot;
  readonly side: OutcomeSide;
  readonly sideLabel: string;
  readonly chance: BigNumber | undefined;
  /** URL 选择侧的 raw coin，如 `"#103951"`。 */
  readonly coin: string;
  /** 规范 OutcomeSlug；URL 是大小写 / 标点变体时与 active slug 不同，壳据此纠正 URL。 */
  readonly slug: string;
  /** 下单读模型：双 coin / quoteToken / 价精度（clamp 0~1）/ size lot。 */
  readonly outcomeMarket: OutcomeMarket;
}

/** 某 slot 的下单读模型（Convert 抽屉按用户选的结果构造，不必先切 active slug）。 */
export function buildOutcomeMarket(market: OutcomeBrowseMarket, slot: OutcomeSlot): OutcomeMarket {
  return new OutcomeMarket({
    outcomeId: slot.outcomeId,
    name: slot.name,
    questionName: market.name,
    quoteToken: slot.quoteToken,
    szDecimals: OUTCOME_SZ_DECIMALS,
    minNotional: OUTCOME_MIN_NOTIONAL,
  });
}

function toActiveOutcomeMarket(target: OutcomeNavigationTarget): ActiveOutcomeMarket {
  return {
    browseMarket: target.market,
    slot: target.slot,
    side: target.side.side,
    sideLabel: target.side.label,
    chance: target.chance,
    coin: target.coin,
    slug: target.slug,
    outcomeMarket: buildOutcomeMarket(target.market, target.slot),
  };
}

/** 按 slug 在给定名单里解析活跃市场；slug 无效时返回 undefined。 */
export function resolveActiveOutcomeMarket(
  slug: string,
  markets: ReadonlyArray<OutcomeBrowseMarket>,
): ActiveOutcomeMarket | undefined {
  const resolved = resolveOutcomeLocator(slug, markets);
  return resolved === null ? undefined : toActiveOutcomeMarket(resolved.target);
}
