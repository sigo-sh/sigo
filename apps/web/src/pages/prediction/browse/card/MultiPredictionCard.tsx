import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { Clock } from "lucide-react";

import {
  useLiveProbability,
  type MultiOutcomeRow,
  type MultiPredictionCardView,
} from "@sigla/prediction";
import {
  formatChancePercent,
  formatEndDate,
  formatVolume,
  splitTopOutcomes,
} from "@sigla/prediction/shell";

import { useLocaleLang } from "@/platform/i18n/localeStore";

import { PredThumb } from "../../PredThumb";
import { FavoriteStar } from "../FavoriteStar";
import { OutcomeDot } from "./OutcomeDot";
import { PREDICTION_CARD_SHELL } from "./predictionCardShell";
import { PricePill } from "./PricePill";

interface MultiPredictionCardProps {
  readonly card: MultiPredictionCardView;
}

/**
 * 一行候选：色点 + 名 + 概率% + 两个**不带价**的 Yes/No 胶囊（照稿 `PredOutcomeRow` 的 mini 档）。
 * WS 实时价覆盖 REST 快照，未到价回退（每行独立订阅，共享一条 socket）——**订阅照旧**：
 * 那个 `%` 本身就是实时概率，胶囊不显价不代表这行不吃实时数据。
 * 色点取 paletteIndex 而非行序——名次交叉时不换色（CONTEXT.md §paletteIndex）。
 */
function OutcomeRow({ outcome }: { readonly outcome: MultiOutcomeRow }): ReactElement {
  const liveChance = useLiveProbability(outcome.yesTokenId);
  const chance = liveChance ?? outcome.chance;
  return (
    <li className="flex items-center gap-2">
      <OutcomeDot paletteIndex={outcome.paletteIndex} />
      <span className="text-foreground text-label min-w-0 flex-1 truncate">{outcome.title}</span>
      <span className="text-foreground text-label shrink-0 font-mono tabular-nums">
        {formatChancePercent(chance)}
      </span>
      {/* 不显价（稿的 mini 档）⇒ 轨道回到稿的 88px，省下的宽度归左边的候选名截断。
          🔴 别把价加回来：`Yes` 价就是同行那个 `%` 本身、`No` 是它的补数（详见 PricePill JSDoc）。 */}
      <div className="flex w-[100px] shrink-0 gap-[5px]">
        <PricePill side="yes" size="sm" />
        <PricePill side="no" size="sm" />
      </div>
    </li>
  );
}

/**
 * MultiPredictionCard — Trending 多候选卡（照 mockup prediction-pc.jsx `PredCard`（multi 分支）还原结构）。
 *
 * event 聚 N 个独立二元腿，每行 = 候选名 + 该腿 Yes 隐含概率（domain 已按 chance 降序、**不归一化**）；
 * 展示 top-N，超出收进 "+N more"。全只读——无下单票据（点卡进详情为 ticket 04）。
 */
export function MultiPredictionCard({ card }: MultiPredictionCardProps): ReactElement {
  const locale = useLocaleLang();
  const { shown, moreCount } = splitTopOutcomes(card.outcomes);
  const endLabel = formatEndDate(card.endDateIso, locale);
  return (
    <article className={PREDICTION_CARD_SHELL}>
      {/* header */}
      <div className="flex items-start gap-3">
        <PredThumb imageUrl={card.imageUrl} />
        <h3 className="text-foreground text-body-lg m-0 line-clamp-2 min-w-0 flex-1 leading-[1.3] font-semibold tracking-[-0.01em]">
          {card.title}
        </h3>
      </div>

      {/* top outcome rows */}
      <ul className="m-0 flex list-none flex-col gap-[7px] p-0">
        {shown.map((outcome) => (
          <OutcomeRow key={outcome.marketId} outcome={outcome} />
        ))}
      </ul>

      {/* footer */}
      <div className="border-border text-muted-foreground text-label mt-auto flex items-center gap-3 border-t pt-2.5 font-medium">
        <span className="text-foreground/80 font-semibold">
          <Trans>{formatVolume(card.volume)} Vol.</Trans>
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          {moreCount > 0 ? (
            <span className="font-semibold">
              <Trans>+{moreCount} more</Trans>
            </span>
          ) : (
            endLabel && (
              <span className="inline-flex items-center gap-1">
                <Clock className="size-3" />
                {endLabel}
              </span>
            )
          )}
          <FavoriteStar eventId={card.eventId} />
        </div>
      </div>
    </article>
  );
}
