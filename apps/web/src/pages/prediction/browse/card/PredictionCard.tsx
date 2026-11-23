import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { Clock } from "lucide-react";

import type { BinaryPredictionCardView } from "@sigla/prediction";
import { formatCents, formatEndDate, formatVolume } from "@sigla/prediction/shell";

import { useLocaleLang } from "@/platform/i18n/localeStore";

import { PredThumb } from "../../PredThumb";
import { FavoriteStar } from "../FavoriteStar";
import { useLiveBinaryView } from "../useLiveBinaryView";
import { PREDICTION_CARD_SHELL } from "./predictionCardShell";
import { PricePill } from "./PricePill";
import { ProbGauge } from "./ProbGauge";

interface PredictionCardProps {
  readonly card: BinaryPredictionCardView;
}

/** Trending binary 卡：缩略图 / 标题 / Yes 半环 / 只读 Yes-No 价 / 24h Vol / 截止。 */
export function PredictionCard({ card }: PredictionCardProps): ReactElement {
  const locale = useLocaleLang();
  const endLabel = formatEndDate(card.endDateIso, locale);
  // WS 实时 Yes 概率覆盖 REST 快照；未到价（冷启动）→ 回退快照（ticket 02）。
  const { yesChance, yesCents, noCents } = useLiveBinaryView(card);
  return (
    <article className={PREDICTION_CARD_SHELL}>
      {/* header */}
      <div className="flex items-start gap-3">
        <PredThumb imageUrl={card.imageUrl} />
        <h3 className="text-foreground text-body-lg m-0 line-clamp-2 min-w-0 flex-1 leading-[1.3] font-semibold tracking-[-0.01em]">
          {card.title}
        </h3>
        <ProbGauge chance={yesChance} />
      </div>

      {/* read-only Yes/No prices */}
      <div className="mt-auto flex gap-2">
        <PricePill side="yes" cents={formatCents(yesCents)} />
        <PricePill side="no" cents={formatCents(noCents)} />
      </div>

      {/* footer */}
      <div className="border-border text-muted-foreground text-label flex items-center gap-3 border-t pt-2.5 font-medium">
        <span className="text-foreground/80 font-semibold">
          <Trans>{formatVolume(card.volume)} Vol.</Trans>
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          {endLabel && (
            <span className="inline-flex items-center gap-1">
              <Clock className="size-3" />
              {endLabel}
            </span>
          )}
          <FavoriteStar eventId={card.eventId} />
        </div>
      </div>
    </article>
  );
}
