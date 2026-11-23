import type { MouseEvent, ReactElement } from "react";
import { useLingui } from "@lingui/react/macro";
import { Star } from "lucide-react";

import { useIsEventFavorite, useToggleEventFavorite } from "@sigla/prediction";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

interface FavoriteStarProps {
  /** Gamma event id（收藏主键）。 */
  readonly eventId: string;
}

/**
 * FavoriteStar — Trending 卡右下的本地收藏星（PRD「本地收藏」，issue 06）。
 *
 * 卡片外裹 `<Link>` → 点星须 `preventDefault + stopPropagation` 拦住导航，只切收藏态。
 * 收藏集经 @sigla/prediction headless store 持久化到 localStorage，零身份、刷新后保留。
 */
export function FavoriteStar({ eventId }: FavoriteStarProps): ReactElement {
  const { t } = useLingui();
  const isFavorite = useIsEventFavorite(eventId);
  const toggle = useToggleEventFavorite();

  const onToggle = (e: MouseEvent) => {
    // 卡片是链接：拦住冒泡与默认导航，点星只切收藏，不进详情。
    e.preventDefault();
    e.stopPropagation();
    toggle(eventId);
  };

  return (
    <Button
      variant="ghost"
      size="small"
      iconOnly
      onClick={onToggle}
      data-testid="prediction-favorite"
      aria-pressed={isFavorite}
      aria-label={isFavorite ? t`Remove from favorites` : t`Add to favorites`}
      className={cn(
        "-mr-1 shrink-0",
        isFavorite ? "text-warning hover:text-warning" : "text-muted-foreground",
      )}
    >
      <Star className={cn("size-4", isFavorite && "fill-current")} />
    </Button>
  );
}
