import type { OutcomeBrowseMarket, OutcomeQuestion } from "../../domain/entities/OutcomeQuestion";

export type OutcomePositionMarketKey = `market:outcome:${number}` | `market:question:${number}`;

function isQuestionMarket(market: OutcomeBrowseMarket): market is OutcomeQuestion {
  return market.identity.kind === "question";
}

/**
 * 一等市场的过滤分组键：question 按 questionId 合并其名下所有 slot，standalone 按自身
 * outcomeId（SIGLA-1452 story 21）。`@sigla/portfolio` 的 `useAccountActivity` 算当前活跃
 * outcome 市场的 Active 过滤键也要用同一条规则（而非各自手搓一份同构 ternary，code review 发现），
 * 故导出。
 */
export function outcomePositionMarketKeyOf(
  browseMarket: OutcomeBrowseMarket,
): OutcomePositionMarketKey {
  return isQuestionMarket(browseMarket)
    ? `market:question:${browseMarket.questionId}`
    : `market:outcome:${browseMarket.outcomeId}`;
}
