import type { JSX, MouseEvent } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ExternalLink } from "lucide-react";

import type { Address } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit/lib/utils";
import {
  DropdownMenu,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { FlatDropdownMenuContent } from "@sigla/uikit/ui/flat";

import type { RecentTradeTraderLinks } from "../types";

function openTraderFromMenu(
  event: MouseEvent<HTMLAnchorElement>,
  address: Address,
  onOpenTrader: ((address: Address) => void) | undefined,
): void {
  if (onOpenTrader === undefined) return;
  // ⌘/Ctrl/Shift/中键留给浏览器开新标签；普通点击走壳注入的 SPA 导航。
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
  event.preventDefault();
  onOpenTrader(address);
}

function PartyLink({
  side,
  party,
  links,
}: {
  readonly side: "buyer" | "seller";
  readonly party: Address;
  readonly links: RecentTradeTraderLinks;
}): JSX.Element {
  const address = links.formatTraderAddress?.(party) ?? party;
  return (
    <DropdownMenuItem asChild>
      <a
        href={links.getTraderHref(party)}
        onClick={(event) => {
          openTraderFromMenu(event, party, links.onOpenTrader);
        }}
      >
        {side === "buyer" ? <Trans>Buyer {address}</Trans> : <Trans>Seller {address}</Trans>}
      </a>
    </DropdownMenuItem>
  );
}

export function RecentTradePartyMenu({
  buyer,
  seller,
  links,
}: {
  readonly buyer?: Address;
  readonly seller?: Address;
  readonly links: RecentTradeTraderLinks;
}): JSX.Element | null {
  const { t } = useLingui();
  if (buyer === undefined && seller === undefined) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* eslint-disable-next-line no-restricted-syntax -- 隐形整行点击层。uikit Button 自带高度和 hover:bg-fill，会盖住 24.5px 成交行。 */}
        <button
          type="button"
          aria-label={t`Open buyer or seller`}
          className="absolute inset-0 z-0 cursor-pointer focus:outline-none focus-visible:ring-1"
        />
      </DropdownMenuTrigger>
      <FlatDropdownMenuContent align="end">
        <DropdownMenuGroup>
          {buyer !== undefined && <PartyLink side="buyer" party={buyer} links={links} />}
          {seller !== undefined && <PartyLink side="seller" party={seller} links={links} />}
        </DropdownMenuGroup>
      </FlatDropdownMenuContent>
    </DropdownMenu>
  );
}

function stopExplorerEvent(event: { stopPropagation(): void }): void {
  event.stopPropagation();
}

/** 时间列的 explorer 外链。行可点时抬到整行点击层之上，点击只开外链、不弹菜单。 */
export function RecentTradeExplorerLink({
  href,
  raised,
}: {
  readonly href: string;
  readonly raised: boolean;
}): JSX.Element {
  const { t } = useLingui();
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn("hover:text-foreground inline-flex shrink-0", raised && "relative z-10")}
      aria-label={t`View transaction`}
      onClick={raised ? stopExplorerEvent : undefined}
      onPointerDown={raised ? stopExplorerEvent : undefined}
    >
      <ExternalLink className="size-3" aria-hidden="true" />
    </a>
  );
}
