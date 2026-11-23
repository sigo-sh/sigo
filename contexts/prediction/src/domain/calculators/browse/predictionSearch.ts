/**
 * Prediction 搜索的领域词汇与结果投影。
 *
 * 搜索结果不是 Trending 卡片：它既要支持已结算事件，也要为结果行提供统一的首选项赔率与元数据。
 * 排序和首选项选择放在 domain，Web / Worker 只负责格式化和装配。
 */
import BigNumber from "bignumber.js";

import type { PredictionEvent } from "../../entities/PredictionEvent";
import type {
  PredictionSearchSort,
  PredictionSearchStatus,
} from "../../value-objects/predictionSearchQuery";
import { projectPredictionCard } from "../market/predictionCard";

const HALF = new BigNumber("0.5");

/** 搜索结果页首选项：标签 + 概率，赔率缺失时保留 null 而不是编造 0%。 */
export interface PredictionSearchResultView {
  readonly marketCount: number;
  readonly leadLabel: string | null;
  readonly leadChance: BigNumber | null;
}

/**
 * 从统一卡片投影中提取结果行首选项。
 *
 * 这是展示用读模型，不改变 `PredictionCardView` 的形状；unsupported 事件仍可出现在搜索结果里，
 * 只是结果行的赔率区域为空，避免搜索因卡片种类不支持而静默漏掉事件。
 */
export function projectPredictionSearchResult(event: PredictionEvent): PredictionSearchResultView {
  const card = projectPredictionCard(event);
  if (card?.kind === "binary") {
    return {
      marketCount: event.markets.length,
      leadLabel: "Yes",
      leadChance: card.yesChance,
    };
  }
  if (card?.kind === "multi") {
    const lead = card.outcomes[0];
    return {
      marketCount: event.markets.length,
      leadLabel: lead?.title ?? null,
      leadChance: lead?.chance ?? null,
    };
  }
  if (card?.kind === "updown") {
    return {
      marketCount: event.markets.length,
      leadLabel: "Up",
      leadChance: card.upChance,
    };
  }
  if (card?.kind === "game") {
    const lead = card.outcomes[0];
    return {
      marketCount: event.markets.length,
      leadLabel: lead?.title ?? null,
      leadChance: lead?.chance ?? null,
    };
  }

  const lead = event.markets
    .flatMap((market) => market.tokens)
    .reduce<{ label: string; chance: BigNumber } | null>(
      (current, token) =>
        current === null || token.price.gt(current.chance)
          ? { label: token.label, chance: token.price }
          : current,
      null,
    );
  return {
    marketCount: event.markets.length,
    leadLabel: lead?.label ?? null,
    leadChance: lead?.chance ?? null,
  };
}

function compareDescending(left: BigNumber, right: BigNumber): number {
  return right.comparedTo(left) ?? 0;
}

/** 指标缺失的事件排在有真实指标的事件之后，避免把未知值与真实 0 混为一谈。 */
function compareMetricAvailability(left: PredictionEvent, right: PredictionEvent): number {
  if (left.metricsAvailable === right.metricsAvailable) return 0;
  return left.metricsAvailable ? -1 : 1;
}

function compareEndDate(left: PredictionEvent, right: PredictionEvent): number {
  const leftTime =
    left.endDateIso === null ? Number.POSITIVE_INFINITY : Date.parse(left.endDateIso);
  const rightTime =
    right.endDateIso === null ? Number.POSITIVE_INFINITY : Date.parse(right.endDateIso);
  const safeLeft = Number.isFinite(leftTime) ? leftTime : Number.POSITIVE_INFINITY;
  const safeRight = Number.isFinite(rightTime) ? rightTime : Number.POSITIVE_INFINITY;
  return safeLeft === safeRight ? 0 : safeLeft < safeRight ? -1 : 1;
}

function closestOutcomeDistance(event: PredictionEvent): BigNumber {
  return event.markets
    .flatMap((market) => market.tokens)
    .reduce((closest, token) => {
      const distance = token.price.minus(HALF).abs();
      return distance.lt(closest) ? distance : closest;
    }, new BigNumber(1));
}

/** 结果页排序：所有金额 / 概率比较都走 BigNumber。 */
export function comparePredictionSearchEvents(
  left: PredictionEvent,
  right: PredictionEvent,
  sort: PredictionSearchSort,
): number {
  switch (sort) {
    case "trend": {
      const byAvailability = compareMetricAvailability(left, right);
      if (byAvailability !== 0) return byAvailability;
      return compareDescending(left.volume24hr, right.volume24hr);
    }
    case "liq": {
      const byAvailability = compareMetricAvailability(left, right);
      if (byAvailability !== 0) return byAvailability;
      return compareDescending(left.liquidity, right.liquidity);
    }
    case "vol": {
      const byAvailability = compareMetricAvailability(left, right);
      if (byAvailability !== 0) return byAvailability;
      return compareDescending(left.volume, right.volume);
    }
    case "new": {
      const byNew = Number(right.isNew) - Number(left.isNew);
      if (byNew !== 0) return byNew;
      const leftCreated = left.createdAtIso === null ? 0 : Date.parse(left.createdAtIso);
      const rightCreated = right.createdAtIso === null ? 0 : Date.parse(right.createdAtIso);
      if (
        Number.isFinite(leftCreated) &&
        Number.isFinite(rightCreated) &&
        leftCreated !== rightCreated
      ) {
        return rightCreated > leftCreated ? 1 : -1;
      }
      const byAvailability = compareMetricAvailability(left, right);
      if (byAvailability !== 0) return byAvailability;
      return compareDescending(left.volume, right.volume);
    }
    case "end":
      return compareEndDate(left, right);
    case "comp":
      return closestOutcomeDistance(left).comparedTo(closestOutcomeDistance(right)) ?? 0;
  }
}

export function sortPredictionSearchEvents(
  events: readonly PredictionEvent[],
  sort: PredictionSearchSort,
): PredictionEvent[] {
  return [...events].sort((left, right) => comparePredictionSearchEvents(left, right, sort));
}

export function filterPredictionSearchEvents(
  events: readonly PredictionEvent[],
  status: PredictionSearchStatus,
): PredictionEvent[] {
  if (status === "all") return [...events];
  const resolved = status === "resolved";
  return events.filter((event) => event.isResolved === resolved);
}
