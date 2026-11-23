// 匿名地址交易员页的资料卡（SIGLA-2110 / ADR-0251，按稿 web-profile viewer=anonymous 对齐）：渐变头像、
// 标题（Leaderboard 名优先，没有则短地址）、Not on Sigla、可复制地址；上榜时给排名徽章（点进 Leaderboard），
// 有链上记录时给首笔成交月份。
// 与 `ProfileCard` 同版式，但不展示关注 / 粉丝 / 加入时间——匿名地址没有 Sigla 身份，也没有简介。
import { useState, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Copy } from "lucide-react";

import { shortenAddress, type Address } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";

import { AnonymousTraderAvatar } from "@/account";

export function TraderCard({
  address,
  title,
  rank,
  firstTradeAt,
  actions,
}: {
  readonly address: Address;
  /** Leaderboard displayName 优先，没有则短地址。 */
  readonly title: string;
  /** 30D PnL 排名；未上榜为 undefined。 */
  readonly rank: number | undefined;
  /** 链上最早记录的时间戳；没有记录时不显示。 */
  readonly firstTradeAt: number | undefined;
  readonly actions: ReactNode;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const [copied, setCopied] = useState(false);
  const firstTrade = firstTradeAt === undefined ? undefined : new Date(firstTradeAt);
  return (
    <aside
      data-testid="trader-card"
      className="flex w-[300px] shrink-0 flex-col gap-3.5 self-start lg:sticky lg:top-8"
    >
      <AnonymousTraderAvatar seed={address} testId="trader-avatar" className="size-[88px]" />
      <div className="flex flex-col items-start gap-0.5">
        <span data-testid="trader-name" className="text-title max-w-full font-bold break-words">
          {title}
        </span>
        <span
          data-testid="trader-not-on-sigla"
          className="border-border text-label text-muted-foreground mt-1 flex h-[22px] items-center rounded-full border px-2 font-semibold"
        >
          <Trans>Not on Sigla</Trans>
        </span>
      </div>
      <Button
        type="button"
        variant="ghost"
        aria-label={t`Copy address`}
        data-testid="trader-copy-address"
        className="bg-fill-2 text-label text-muted-foreground h-6 gap-1.5 self-start rounded-full px-2.5 font-normal tabular-nums"
        onClick={() => {
          void navigator.clipboard
            .writeText(address)
            .then(() => setCopied(true))
            .catch(() => undefined);
        }}
      >
        {copied ? t`Copied` : shortenAddress(address)}
        <Copy className="size-3" aria-hidden="true" />
      </Button>
      {(rank !== undefined || firstTrade !== undefined) && (
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
          {rank !== undefined && (
            <Link
              to="/$locale/leaderboard"
              params={{ locale }}
              data-testid="trader-rank"
              className="text-label text-muted-foreground hover:text-foreground flex items-center gap-1.5"
            >
              <span className="bg-fill-2 text-foreground rounded-control flex h-5 min-w-5 items-center justify-center px-1.5 font-mono font-semibold tabular-nums">
                {`#${rank}`}
              </span>
              <Trans>Leaderboard · 30D PnL</Trans>
            </Link>
          )}
          {firstTrade !== undefined && (
            <span data-testid="trader-first-trade" className="text-label text-muted-foreground">
              <Trans>
                First trade {i18n.date(firstTrade, { month: "short", year: "numeric" })}
              </Trans>
            </span>
          )}
        </div>
      )}
      <div className="mt-1">{actions}</div>
    </aside>
  );
}
