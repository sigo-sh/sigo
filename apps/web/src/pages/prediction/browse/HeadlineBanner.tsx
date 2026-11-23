import type { ReactElement, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import {
  useLiveProbability,
  type BinaryPredictionCardView,
  type HeadlineCardView,
  type MultiOutcomeRow,
  type MultiPredictionCardView,
} from "@sigla/prediction";
import {
  complementPrice,
  formatCents,
  formatChancePercent,
  formatVolume,
  priceToCents,
  splitTopOutcomes,
} from "@sigla/prediction/shell";

import { PredThumb } from "../PredThumb";
import { OutcomeSwatch } from "./card/OutcomeDot";
import { PricePill } from "./card/PricePill";
import { ProbGauge } from "./card/ProbGauge";
import { FavoriteStar } from "./FavoriteStar";
import { useLiveBinaryView } from "./useLiveBinaryView";

/**
 * 横幅候选行数上限——**稿子作者自己定的可读性上限**（图例与候选行都切 4）。
 * 与卡片的 top-2 是同一物种（top-N 截断 = 布局决策，留给壳，见 predictionCard 领域注释），
 * 故复用 `splitTopOutcomes`，**不新造领域概念**。
 */
const HEADLINE_OUTCOME_LIMIT = 4;

/** 头条一行候选：色块托 + 名 + 概率 + 两侧价（WS 实时价覆盖 REST 快照，未到价回退）。 */
function HeadlineOutcomeRow({ outcome }: { readonly outcome: MultiOutcomeRow }): ReactElement {
  const liveChance = useLiveProbability(outcome.yesTokenId);
  const chance = liveChance ?? outcome.chance;
  return (
    <li className="border-border flex items-center gap-3 border-t px-0.5 py-[9px] first:border-t-0">
      {/* 色块托绑 paletteIndex 而非行序——名次交叉时不换色（CONTEXT.md §paletteIndex） */}
      <OutcomeSwatch paletteIndex={outcome.paletteIndex} />
      <span className="text-foreground text-body-lg min-w-0 flex-1 truncate font-semibold">
        {outcome.title}
      </span>
      <span className="text-foreground text-title shrink-0 font-mono font-bold tabular-nums">
        {formatChancePercent(chance)}
      </span>
      {/* 侧名必须能容纳长于 Yes/No 的 locale；候选名已有 truncate，可把有限宽度让给操作语义。 */}
      <div className="flex w-[140px] shrink-0 gap-[5px]">
        <PricePill side="yes" size="sm" cents={formatCents(priceToCents(chance))} />
        <PricePill side="no" size="sm" cents={formatCents(priceToCents(complementPrice(chance)))} />
      </div>
    </li>
  );
}

/** 头条多结果主体：前 4 行（不归一化——各行 chance 之和 ≠ 100% 是既定边界，rescale = 杜撰）。 */
function MultiHeadlineBody({ card }: { readonly card: MultiPredictionCardView }): ReactElement {
  const { shown } = splitTopOutcomes(card.outcomes, HEADLINE_OUTCOME_LIMIT);
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {shown.map((outcome) => (
        <HeadlineOutcomeRow key={outcome.marketId} outcome={outcome} />
      ))}
    </ul>
  );
}

/** 头条二元主体：大号半环 + 一对大价格按钮，装在抬高底色的盒里（照稿）。 */
function BinaryHeadlineBody({ card }: { readonly card: BinaryPredictionCardView }): ReactElement {
  const { yesChance, yesCents, noCents } = useLiveBinaryView(card);
  return (
    <div className="bg-fill rounded-container flex items-center gap-[18px] px-4 py-3.5">
      <ProbGauge chance={yesChance} size={74} />
      <div className="flex flex-1 gap-2">
        <PricePill side="yes" cents={formatCents(yesCents)} />
        <PricePill side="no" cents={formatCents(noCents)} />
      </div>
    </div>
  );
}

interface HeadlineBannerProps {
  readonly card: HeadlineCardView;
  /**
   * 右列 = 图例 + 概率历史图（票 06）。
   * 取数失败 / 为空时它自己渲 null，右列即空——**横幅照常渲染，首屏不塌**（图与主体解耦）。
   */
  readonly chart: ReactNode;
}

/**
 * HeadlineBanner — 首屏头条横幅（照 mockup prediction-surfaces.jsx `FeaturedBanner` 还原结构）。
 *
 * 头条 = **官方编辑精选层里首个可渲染的 binary/multi**（`projectTrendingView.headline`，ADR-0087 D7），
 * **不再出现在下方网格**。术语仍叫 headline 而非 featured——`featured` 是那一**批**（我们现在真的消费
 * Gamma 那个字段了），headline 是从里面挑出来上横幅的那一**条**（CONTEXT.md §headlineEvent）。
 * **徽章仍印 FEATURED**：展示语 ≠ 模型语，而且现在它比过去更准。
 *
 * 整块可点进详情（外层 <Link> 由页面给）；收藏星 stopPropagation 不触发导航。全只读、无 Buy 动词。
 * 根上的 `h-full` 是**接住外层栅格 stretch 的那一环**（与右侧 Hot topics 栏等高，ADR-0086 D8）——
 * stretch 只拉到外层 <Link>，不传给孙子。无榜时父高度 auto，百分比高自动退化成 auto，无副作用。
 * **徽章旁的分类名省略**——依赖未接的 `tags`（PRD Out of Scope）。
 */
export function HeadlineBanner({ card, chart }: HeadlineBannerProps): ReactElement {
  return (
    <article
      className="bg-card hover:bg-fill/50 rounded-container grid h-full grid-cols-1 gap-[26px] p-[22px] transition-colors lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]"
      data-testid="prediction-headline"
    >
      {/* ── 左列：身份 + 主体 + 成交量 ── */}
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex items-start gap-[13px]">
          <PredThumb imageUrl={card.imageUrl} size="lg" />
          <div className="min-w-0 flex-1">
            <span className="bg-primary/15 text-primary rounded-control text-caption inline-flex items-center px-1.5 py-0.5 font-extrabold tracking-[0.04em]">
              <Trans>FEATURED</Trans>
            </span>
            <h2 className="text-foreground text-headline m-0 mt-[7px] leading-[1.2] font-extrabold tracking-[-0.025em]">
              {card.title}
            </h2>
          </div>
          <FavoriteStar eventId={card.eventId} />
        </div>

        {card.kind === "binary" ? (
          <BinaryHeadlineBody card={card} />
        ) : (
          <MultiHeadlineBody card={card} />
        )}

        <span className="text-muted-foreground text-label mt-auto font-semibold">
          <Trans>{formatVolume(card.volume)} Vol.</Trans>
        </span>
      </div>

      {/* ── 右列：图例 + 概率历史图（票 06）；取不到图时 chart 自渲 null，此列留空 ── */}
      <div className="flex min-w-0 flex-col gap-2.5">{chart}</div>
    </article>
  );
}
