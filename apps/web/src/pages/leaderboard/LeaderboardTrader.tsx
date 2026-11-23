import { UserRound } from "lucide-react";

import type { LeaderboardRow } from "@sigla/leaderboard";
import type { Address } from "@sigla/shared-kernel";
import { Tooltip, TooltipContent, TooltipTrigger } from "@sigla/uikit/ui/tooltip";

import { handleTraderRowKeyDown } from "./leaderboardTraderNavigation";

interface LeaderboardTraderProps {
  readonly row: LeaderboardRow;
  /** 交易员页 href（本地化），⌘/中键开新标签与复制链接都用它。 */
  readonly traderHref: (address: Address) => string;
  readonly onOpenTrader: (address: Address) => void;
}

export function LeaderboardTrader({ row, traderHref, onOpenTrader }: LeaderboardTraderProps) {
  if (row.displayName === null) return row.traderLabel;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <a
          href={traderHref(row.address)}
          className="inline-flex min-w-0 items-center gap-1.5"
          onClick={(event) => {
            // 名称是真正的链接：⌘/Ctrl/Shift/中键交给浏览器开新标签，其余走 SPA 导航。
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            onOpenTrader(row.address);
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            handleTraderRowKeyDown(event, () => onOpenTrader(row.address));
          }}
        >
          <UserRound aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="min-w-0 break-words">{row.traderLabel}</span>
        </a>
      </TooltipTrigger>
      <TooltipContent className="max-w-[calc(100vw-32px)] font-mono break-all">
        {row.address}
      </TooltipContent>
    </Tooltip>
  );
}
