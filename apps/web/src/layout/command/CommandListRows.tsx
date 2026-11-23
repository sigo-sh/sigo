// ⌘K 列表里的共用行（SIGLA-2111）：市场结果、Ask a bot、搜索中占位。
import { Trans, useLingui } from "@lingui/react/macro";
import { Sparkles, Users, type LucideIcon } from "lucide-react";

import { cn } from "@sigla/uikit";
import { CommandItem } from "@sigla/uikit/ui/command";

import type { MarketsRow } from "@/pages/markets/marketsRows";
import { TONE_TEXT_CLASS } from "@/pages/markets/marketsTone";
import { CoinAvatar } from "@/pages/trade/market-selector/cells";
import { AssetLogo } from "@/platform/asset-branding/AssetLogo";
import {
  currentPerpAssetLogoIdentity,
  currentSpotAssetLogoIdentity,
} from "@/platform/asset-branding/identity";

export const COMMAND_ITEM_CLASS = "text-foreground h-10 gap-2.5 py-0 text-body font-normal";

export function CommandIconSlot({ icon: Icon }: { readonly icon: LucideIcon }) {
  return (
    <span className="text-muted-foreground flex size-[22px] shrink-0 items-center justify-center">
      <Icon className="size-4" aria-hidden="true" />
    </span>
  );
}

export function MarketResultRow({
  row,
  onSelect,
}: {
  readonly row: MarketsRow;
  readonly onSelect: (row: MarketsRow) => void;
}) {
  const { display } = row;
  const logo =
    display.asset.kind === "perp"
      ? currentPerpAssetLogoIdentity(display.asset.coin)
      : display.asset.kind === "spot"
        ? currentSpotAssetLogoIdentity(display.asset.tokenId)
        : undefined;
  const quoteSeparator = row.kind === "spot" ? "/" : "-";
  const change = row.markets.change;
  return (
    <CommandItem
      value={`market:${row.markets.locator}`}
      data-testid={`command-market-${display.target.key}`}
      onSelect={() => onSelect(row)}
      className={COMMAND_ITEM_CLASS}
    >
      <AssetLogo
        identity={logo}
        size={22}
        fallback={<CoinAvatar coin={display.base} size={24} />}
      />
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5 truncate">
        <span className="truncate">
          {display.label}
          {display.quote === undefined ? "" : `${quoteSeparator}${display.quote}`}
        </span>
        <span className="text-muted-foreground text-label">
          {row.kind === "spot" ? <Trans>Spot</Trans> : (display.dex ?? "Perp")}
          {display.leverage === undefined ? "" : ` · ${display.leverage}`}
        </span>
      </span>
      <span className="text-label flex gap-2.5 font-mono">
        <span>{row.display.cells.lastPrice?.text ?? "—"}</span>
        <span className={cn("min-w-[52px] text-right", TONE_TEXT_CLASS[change?.tone ?? "muted"])}>
          {change?.text ?? "—"}
        </span>
      </span>
    </CommandItem>
  );
}

export function AskBotRow({
  value,
  title,
  secondary,
  onSelect,
}: {
  readonly value: string;
  readonly title: string;
  readonly secondary: string;
  readonly onSelect: () => void;
}) {
  return (
    <CommandItem
      value={value}
      data-testid="command-ask-bot"
      onSelect={onSelect}
      className={COMMAND_ITEM_CLASS}
    >
      <span className="text-primary flex size-[22px] shrink-0 items-center justify-center">
        <Sparkles className="size-4" aria-hidden="true" />
      </span>
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5 truncate">
        <span className="truncate">{title}</span>
        <span className="text-muted-foreground text-label truncate">{secondary}</span>
      </span>
    </CommandItem>
  );
}

export function SearchingTradersRow() {
  const { t } = useLingui();
  return (
    <CommandItem value="traders:loading" disabled className={COMMAND_ITEM_CLASS}>
      <span className="text-muted-foreground flex size-[22px] shrink-0 items-center justify-center">
        <Users className="size-4" aria-hidden="true" />
      </span>
      <span className="text-muted-foreground">{t`Searching traders…`}</span>
    </CommandItem>
  );
}
