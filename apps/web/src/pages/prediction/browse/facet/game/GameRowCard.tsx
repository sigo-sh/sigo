import type { ReactElement, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import { useParams } from "@tanstack/react-router";
import { Clock } from "lucide-react";

import type { GamePredictionCardView } from "@sigla/prediction";
import { formatStartTime, formatVolume, isLiveGame } from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";

import { useNowMs } from "../../../useNowMs";
import { FavoriteStar } from "../../FavoriteStar";
import { useLeagueLabel } from "../../leagueCopy";
import { GameRowOddsGrid } from "./GameRowOddsGrid";
import { GAME_ROW_META, GAME_ROW_SHELL } from "./gameRowShell";

function LiveMark({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <span className="text-short inline-flex shrink-0 items-center gap-1 font-semibold">
      <span className="bg-short size-1.5 animate-pulse rounded-full" />
      {children}
    </span>
  );
}

/** Sports / esports facet 使用的行式赛事卡；混合网格仍使用方卡。 */
export function GameRowCard({ card }: { readonly card: GamePredictionCardView }): ReactElement {
  const { locale } = useParams({ from: "/$locale" });
  const live = isLiveGame(card, new Date(useNowMs()));
  const startLabel = formatStartTime(card.startTimeIso, locale);
  const league = useLeagueLabel()(card.leagueSlug);
  const linkTo = {
    to: "/$locale/prediction/markets/$eventSlug",
    params: { locale, eventSlug: card.slug },
  } as const;

  return (
    <article
      className={cn(GAME_ROW_SHELL, "hover:bg-fill-3 transition-colors")}
      data-testid="game-row-card"
      data-card-kind="game"
    >
      <div className={GAME_ROW_META}>
        {live ? (
          <LiveMark>
            {card.gameNumber === null ? <Trans>LIVE</Trans> : <Trans>GAME {card.gameNumber}</Trans>}
          </LiveMark>
        ) : (
          startLabel && (
            <span className="inline-flex shrink-0 items-center gap-1">
              <Clock className="size-3" />
              {startLabel}
            </span>
          )
        )}
        {league !== undefined && <span className="min-w-0 truncate">· {league}</span>}
        <span className="shrink-0">
          · <Trans>{formatVolume(card.volume)} Vol.</Trans>
        </span>
        <FavoriteStar eventId={card.eventId} />
      </div>
      <GameRowOddsGrid card={card} live={live} linkTo={linkTo} />
    </article>
  );
}
