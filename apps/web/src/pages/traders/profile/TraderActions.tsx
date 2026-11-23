// 匿名地址交易员页的动作区（SIGLA-2110 / ADR-0251，与 mobile `TraderIdentity` 同语义）：
// Watch（收藏交易员，对方不可见、跨设备同步）+ Ask Bot（任何地址都可以问）+ 更多菜单（只有复制链接）。
// 地址属于 Sigla 用户时交易员页会 replace 到个人主页，那里仍是 Follow，不走这里。
import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { MoreHorizontal, Star } from "lucide-react";

import type { Address } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { toast } from "@sigla/uikit/ui/sonner";
import { useIsWatchedTrader } from "@sigla/users";
import { toggleWatchedTrader, traderProfileLinkFor } from "@sigla/users/shell";

import { platformRuntime } from "@/boot/platformRuntime";

import { AskBotAboutTrader } from "../../users/profile/AskBotAboutTrader";

export function TraderActions({ address }: { readonly address: Address }) {
  const { t } = useLingui();
  const watched = useIsWatchedTrader(address);
  const [copied, setCopied] = useState(false);
  const link = traderProfileLinkFor(address, platformRuntime.network.getCurrentNetwork());
  return (
    <div className="flex gap-2">
      <Button
        type="button"
        variant={watched ? "secondary" : "secondary"}
        className="flex-1 gap-1.5"
        aria-label={watched ? t`Remove from watched traders` : t`Watch this trader`}
        aria-pressed={watched}
        data-testid="trader-watch"
        leftIcon={<Star aria-hidden="true" className={cn("size-3.5", watched && "fill-current")} />}
        onClick={() => toggleWatchedTrader(address)}
      >
        {watched ? t`Watching` : t`Watch`}
      </Button>
      <AskBotAboutTrader address={address} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="secondary"
            size="regular"
            iconOnly
            aria-label={t`More`}
            data-testid="trader-more"
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem
            data-testid="trader-copy-link"
            onSelect={() => {
              void navigator.clipboard
                .writeText(link)
                .then(() => setCopied(true))
                .catch(() => toast.error(t`Couldn’t copy this link. Try again.`));
            }}
          >
            {copied ? <Trans>Link copied</Trans> : <Trans>Copy trader link</Trans>}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
