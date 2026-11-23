// ⌘K 面板的交易员行（SIGLA-2111 / ADR-0251）：搜索结果、空态发现条目、Top traders、地址直达卡共用同一件。
// 只认 `CommandTrader` 字段渲染，身份 / 隐私规则在 `commandTraders.ts` 里已经定好。
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { Star, Users } from "lucide-react";

import {
  formatSignedOfficialUsd,
  formatSignedRatioPercent,
  safeBN,
  valueSignTone,
} from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import { CommandItem } from "@sigla/uikit/ui/command";
import { shortTraderAddress } from "@sigla/users/shell";

import { AnonymousTraderAvatar, PublicUserAvatar } from "@/account";
import { formatCompactUsd } from "@/platform/format/amountFormat";

import { COMMAND_ITEM_CLASS } from "./CommandListRows";
import type { CommandTrader } from "./commandTraders";

const ADDRESS_ITEM_CLASS = cn(
  COMMAND_ITEM_CLASS,
  "h-auto min-h-[64px] gap-3 rounded-container px-2.5 py-2.5",
);

const VALUE_TONE_CLASS = {
  up: "text-long",
  down: "text-short",
  neutral: "text-foreground",
} as const;

/** 匿名地址没有头像源：用地址哈希挑一组主题色渐变（同稿的冷色圆点，不声称是真实头像）。 */
function Avatar({ trader, size }: { readonly trader: CommandTrader; readonly size: string }) {
  if (trader.userId !== null && trader.avatar !== null) {
    return (
      <span className={cn("relative shrink-0", size)}>
        <PublicUserAvatar avatar={trader.avatar} className={cn("size-full", size)} />
        {trader.watched ? <WatchedStar /> : null}
      </span>
    );
  }
  return (
    <span className={cn("relative shrink-0", size)}>
      <AnonymousTraderAvatar seed={trader.key} className="size-full" />
      {trader.watched ? <WatchedStar /> : null}
    </span>
  );
}

function WatchedStar() {
  return (
    <span className="bg-background absolute -right-0.5 -bottom-0.5 flex size-3 items-center justify-center rounded-full">
      <Star aria-hidden="true" className="text-warning size-2 fill-current" />
    </span>
  );
}

/** 交易员副行：Sigla 身份给 `@handle`（公开交易表现再带短地址），匿名地址给短地址 + Not on Sigla。 */
function useTraderSubline(trader: CommandTrader): string {
  const { i18n } = useLingui();
  const wallet = shortTraderAddress(trader.walletAddress);
  const address = shortTraderAddress(trader.address);
  if (trader.username !== null) {
    return trader.walletAddress === null
      ? `@${trader.username}`
      : `@${trader.username} · ${wallet}`;
  }
  return address === ""
    ? i18n._(msg`Not on Sigla`)
    : i18n._(msg({ message: `${ph({ address })} · Not on Sigla` }));
}

/** 空态发现条目的来源注记。 */
function sourceNote(trader: CommandTrader): "watched" | "following" | "recent" | null {
  if (trader.source === "watched" || trader.source === "following" || trader.source === "recent")
    return trader.source;
  return null;
}

function SourceNote({ source }: { readonly source: "watched" | "following" | "recent" }) {
  const { t } = useLingui();
  const labels = {
    watched: t`Watching`,
    following: t`Following`,
    recent: t`Recently viewed`,
  } as const;
  return <span className="text-muted-foreground text-label shrink-0">{labels[source]}</span>;
}

function PnlStat({ trader }: { readonly trader: CommandTrader }) {
  const { t } = useLingui();
  if (trader.pnl === null) return null;
  const pnl = safeBN(trader.pnl);
  return (
    <span className="flex shrink-0 flex-col items-end">
      <span className={cn("text-label font-mono", VALUE_TONE_CLASS[valueSignTone(pnl)])}>
        {formatSignedOfficialUsd(pnl)}
      </span>
      <span className="text-muted-foreground text-caption mt-0.5">{t`30D PnL`}</span>
    </span>
  );
}

function RecommendationStat({ trader }: { readonly trader: CommandTrader }) {
  const { i18n } = useLingui();
  if (trader.pnl === null) return null;
  const pnl = safeBN(trader.pnl);
  const roi = trader.roi === null ? null : safeBN(trader.roi);
  const compact = formatCompactUsd(pnl);
  const roiText = roi === null ? null : `${roi.gt(0) ? "+" : ""}${formatSignedRatioPercent(roi)}`;
  return (
    <span className="flex shrink-0 flex-col items-end">
      <span className={cn("text-label font-mono", VALUE_TONE_CLASS[valueSignTone(pnl)])}>
        {pnl.gt(0) ? `+${compact}` : compact}
      </span>
      {roiText === null ? null : (
        <span className="text-muted-foreground text-caption mt-0.5">
          {i18n._(msg({ message: `ROI ${ph({ roi: roiText })}` }))}
        </span>
      )}
    </span>
  );
}

function AddressCardStat({ trader }: { readonly trader: CommandTrader }) {
  const { i18n } = useLingui();
  const value = trader.accountValue === null ? null : safeBN(trader.accountValue);
  const pnl = trader.pnl === null ? null : safeBN(trader.pnl);
  if (value === null && pnl === null) return null;
  const valueText = value === null ? null : formatSignedOfficialUsd(value);
  const pnlText = pnl === null ? null : formatSignedOfficialUsd(pnl);
  return (
    <span className="flex shrink-0 flex-col items-end gap-0.5">
      {valueText === null ? null : (
        <span className="text-label font-mono">
          {i18n._(msg({ message: `${ph({ value: valueText })} value` }))}
        </span>
      )}
      {pnl === null || pnlText === null ? null : (
        <span className={cn("text-label font-mono", VALUE_TONE_CLASS[valueSignTone(pnl)])}>
          {i18n._(msg({ message: `${ph({ pnl: pnlText })} 30D` }))}
        </span>
      )}
    </span>
  );
}

export function CommandTraderRow({
  trader,
  variant = "row",
  onSelect,
}: {
  readonly trader: CommandTrader;
  /** `address` = 完整地址直达卡，比普通行大一号。 */
  readonly variant?: "row" | "address";
  readonly onSelect: (trader: CommandTrader) => void;
}) {
  const { i18n } = useLingui();
  const subline = useTraderSubline(trader);
  const note = sourceNote(trader);
  const size = variant === "address" ? "size-[32px]" : "size-[22px]";
  return (
    <CommandItem
      value={`trader:${trader.key}`}
      data-testid={`command-trader-${trader.key}`}
      aria-label={i18n._(msg({ message: `Open trader ${ph({ trader: trader.label })}` }))}
      onSelect={() => onSelect(trader)}
      className={variant === "address" ? ADDRESS_ITEM_CLASS : COMMAND_ITEM_CLASS}
    >
      <Avatar trader={trader} size={size} />
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5 truncate">
        <span className="truncate">{trader.label}</span>
        <span className="text-muted-foreground text-label truncate">{subline}</span>
      </span>
      {variant === "address" ? (
        <AddressCardStat trader={trader} />
      ) : note !== null ? (
        <SourceNote source={note} />
      ) : trader.source === "recommendation" ? (
        <RecommendationStat trader={trader} />
      ) : trader.pnl !== null ? (
        <PnlStat trader={trader} />
      ) : trader.followerCount !== null ? (
        <span className="text-muted-foreground text-label shrink-0">
          <Plural value={trader.followerCount} one="# follower" other="# followers" />
        </span>
      ) : null}
    </CommandItem>
  );
}

/** Traders 分组的 See all 行：原地展开到 server 返回上限。 */
export function SeeAllTradersRow({
  total,
  onSelect,
}: {
  readonly total: number;
  readonly onSelect: () => void;
}) {
  return (
    <CommandItem
      value="traders:see-all"
      data-testid="command-traders-see-all"
      onSelect={onSelect}
      className={COMMAND_ITEM_CLASS}
    >
      <span className="text-muted-foreground flex size-[22px] shrink-0 items-center justify-center">
        <Users aria-hidden="true" className="size-4" />
      </span>
      <span className="truncate">
        <Plural value={total} one="See all # trader" other="See all # traders" />
      </span>
    </CommandItem>
  );
}
