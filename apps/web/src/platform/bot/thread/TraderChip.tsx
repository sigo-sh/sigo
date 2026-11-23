// 交易员页「问 Bot」的交易员地址卡（SIGLA-2089 / SIGLA-2108）：输入框上方一枚可移除的 chip，随首条消息发出；
// 线程回放里同一枚（无 onRemove）展示在那条用户消息上方。userId 可选：匿名地址只有 address，chip 只显示短地址。
import { useLingui } from "@lingui/react/macro";
import { X } from "lucide-react";

import type { ChatAttachment } from "@sigla/bot";
import { shortenAddress } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { usePublicUserProfile } from "@sigla/users";

import { publicUserSource } from "@/platform/users/publicUserSource";

export type TraderAttachment = Extract<ChatAttachment, { readonly kind: "trader" }>;

export function TraderChip({
  attachment,
  onRemove,
}: {
  readonly attachment: TraderAttachment;
  /** 缺省 = 只读（线程回放）。 */
  readonly onRemove?: () => void;
}) {
  const { t } = useLingui();
  // 昵称 / 用户名按 userId 回查公开资料（展示数据，不进模型）；匿名地址没有 userId，查不到也退回只显示短地址。
  const profile = usePublicUserProfile(
    publicUserSource(),
    attachment.userId ?? "",
    attachment.userId !== undefined,
  ).data;
  const short = shortenAddress(attachment.address);
  return (
    <div className="flex flex-wrap gap-1.5" data-testid="bot-chat-trader-chips">
      <span
        data-testid="bot-chat-trader-chip"
        className="bg-fill-2 rounded-control text-label inline-flex h-6 items-center gap-1.5 pr-1 pl-2"
      >
        <span className="text-muted-foreground">{t`Trader`}</span>
        <span>{profile ? `@${profile.username} · ${short}` : short}</span>
        {onRemove !== undefined && (
          <Button
            type="button"
            variant="ghost"
            size="regular"
            iconOnly
            aria-label={t`Remove`}
            className="text-muted-foreground rounded-control size-4 p-0"
            onClick={onRemove}
          >
            <X className="size-3" />
          </Button>
        )}
      </span>
    </div>
  );
}
