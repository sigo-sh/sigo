/**
 * outcome 的「群聊市场名单」投影（`@sigla/outcome/server` 门，SIGLA-2298 自动群绑定解析用）：在架、可交易的每个
 * outcome → 它所属的市场（question / standalone）、标题与 recurring 系列身份。
 *
 * - 可交易全集与交易页同一口径：question 只算未结算的 named outcome（`slots`），fallback 腿不可交易；
 *   standalone 在 `outcomeMeta` 里即在架。
 * - recurring 系列 = description 的 `class` / `underlying` / `period`（同一组合至多一个系列）：
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/trading/contract-specifications#recurring-outcomes
 */
import { parseOutcomePipeMetadata } from "../../domain/metadata/outcomePipeMetadata";
import { projectOutcomeBrowseMarkets, type OutcomeMetaDto } from "../outcomeUniverseDto";

export interface OutcomeRecurringSeries {
  readonly className: string;
  readonly underlying: string;
  readonly period: string;
}

export interface OutcomeGroupMarketEntry {
  readonly outcomeId: number;
  /** 所属 question；standalone = null。 */
  readonly questionId: number | null;
  readonly series: OutcomeRecurringSeries | null;
  /** 所属市场的标题（question 标题 / standalone 标题，与浏览页同一套模板渲染）。 */
  readonly title: string;
}

function seriesOf(description: string | undefined): OutcomeRecurringSeries | null {
  if (description === undefined) return null;
  const metadata = parseOutcomePipeMetadata(description);
  const className = metadata["class"]?.trim();
  const underlying = metadata["underlying"]?.trim();
  const period = metadata["period"]?.trim();
  return className && underlying && period ? { className, underlying, period } : null;
}

export function projectOutcomeGroupMarkets(dto: OutcomeMetaDto): OutcomeGroupMarketEntry[] {
  const questionDescriptions = new Map(
    dto.meta.questions.map((question) => [question.question, question.description]),
  );
  const outcomeDescriptions = new Map(
    dto.meta.outcomes.map((outcome) => [outcome.outcome, outcome.description]),
  );
  return projectOutcomeBrowseMarkets(dto).flatMap((market): OutcomeGroupMarketEntry[] => {
    if (market.identity.kind === "question") {
      const { questionId } = market.identity;
      const series = seriesOf(questionDescriptions.get(questionId));
      return market.slots.map((slot) => ({
        outcomeId: slot.outcomeId,
        questionId,
        series,
        title: market.name,
      }));
    }
    const { outcomeId } = market.identity;
    return [
      {
        outcomeId,
        questionId: null,
        series: seriesOf(outcomeDescriptions.get(outcomeId)),
        title: market.name,
      },
    ];
  });
}
