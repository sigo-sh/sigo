// 置顶条 + 置顶列表（SIGLA-2331 照 `web-group-pins` 稿）：条上是最新一条置顶的快照，点正文跳原消息；
// 右侧 All pins · N 开列表浮层（新 → 旧，每频道 ≤ 50 条）。已归档的标 Archived（服务端下发），原消息已删显示
// Message deleted，纯图片显示 Photo 占位（预览三态在内核）。
import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Image as ImageIcon, List, Pin, X } from "lucide-react";

import type { GroupPinView } from "@sigla/social";
import { groupPinPreviewOf } from "@sigla/social/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@sigla/uikit/ui/popover";

import { useDmPeer } from "@/platform/social/useDmPeer";

import { GROUP_COLUMN } from "./groupLayout";

export function GroupPinBar({
  pins,
  onJump,
}: {
  /** 新 → 旧。 */
  readonly pins: readonly GroupPinView[];
  readonly onJump: (pin: GroupPinView) => void;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const latest = pins[0];
  if (latest === undefined) return null;
  const jump = (pin: GroupPinView) => {
    setOpen(false);
    onJump(pin);
  };
  return (
    <div className="border-hair flex shrink-0 justify-center border-b py-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <div className={cn(GROUP_COLUMN, "px-6")}>
            <div
              data-testid="group-pins"
              className="bg-fill-2 rounded-container flex items-center gap-1 py-1 pr-1 pl-3"
            >
              <Pin aria-hidden className="text-primary size-3.5 shrink-0" />
              <Button
                type="button"
                variant="ghost"
                aria-label={t`Jump to pinned message`}
                data-testid={`group-pin-${latest.seq}`}
                className="h-auto min-w-0 flex-1 flex-col items-start gap-px px-1.5 py-0.5 font-normal"
                onClick={() => jump(latest)}
              >
                <span className="text-caption text-primary font-medium">{t`Pinned message`}</span>
                <span className="text-body block w-full truncate text-left">
                  <GroupPinPreviewText pin={latest} />
                </span>
              </Button>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  size="small"
                  variant="ghost"
                  data-testid="group-pins-all"
                  leftIcon={<List />}
                  className={cn(
                    "text-muted-foreground hover:text-foreground shrink-0",
                    open && "bg-fill text-foreground",
                  )}
                >
                  <Trans>All pins · {pins.length}</Trans>
                </Button>
              </PopoverTrigger>
            </div>
          </div>
        </PopoverAnchor>
        <PopoverContent
          role="dialog"
          aria-label={t`Pinned messages`}
          data-testid="group-pins-list"
          align="end"
          alignOffset={24}
          sideOffset={6}
          className="w-[380px]"
        >
          <div className="flex items-center gap-2 pt-1.5 pr-1.5 pb-2 pl-2.5">
            <span className="text-body-lg flex-1 font-semibold">{t`Pinned messages`}</span>
            <span className="text-caption text-muted-foreground tabular-nums">{pins.length}</span>
            <Button
              type="button"
              size="small"
              iconOnly
              variant="ghost"
              aria-label={t({ message: "Close", context: "dialog-action" })}
              className="text-muted-foreground size-6"
              onClick={() => setOpen(false)}
            >
              <X />
            </Button>
          </div>
          <div className="border-overlay-border -mx-1.5 mb-1 h-px border-t" />
          <div data-thin-scroll className="max-h-[420px] overflow-y-auto">
            {pins.map((pin) => (
              <GroupPinRow key={pin.seq} pin={pin} onJump={() => jump(pin)} />
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function GroupPinRow({ pin, onJump }: { readonly pin: GroupPinView; readonly onJump: () => void }) {
  const { t, i18n } = useLingui();
  const sender = useDmPeer(pin.senderId);
  const who = sender.user?.username ? `@${sender.user.username}` : sender.name;
  const time = i18n.date(new Date(pin.messageCreatedAt), {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <Button
      type="button"
      variant="ghost"
      data-testid={`group-pins-row-${pin.seq}`}
      aria-label={t({ message: `Jump to message from ${who}` })}
      className="rounded-overlay-item h-auto w-full flex-col items-stretch gap-0.5 px-2.5 py-2 text-left font-normal"
      onClick={onJump}
    >
      <span className="flex items-center gap-1.5">
        <span className="text-label font-semibold">{who}</span>
        <span className="text-caption text-text-3 flex-1">{time}</span>
        {pin.archived === true && (
          <span
            data-testid="group-pin-archived"
            className="bg-fill-2 text-caption text-muted-foreground rounded-full px-1.5"
          >
            {t`Archived`}
          </span>
        )}
      </span>
      <span className="text-body line-clamp-2 whitespace-normal">
        <GroupPinPreviewText pin={pin} />
      </span>
    </Button>
  );
}

/** 预览三态：已删（斜体灰）· 纯图片（图标 + Photo）· 正文快照。 */
function GroupPinPreviewText({ pin }: { readonly pin: GroupPinView }) {
  const { t } = useLingui();
  const preview = groupPinPreviewOf(pin);
  if (preview.kind === "deleted")
    return <span className="text-muted-foreground italic">{t`Message deleted`}</span>;
  if (preview.kind === "photo")
    return (
      <span data-testid="group-pin-photo" className="inline-flex items-center gap-1">
        <ImageIcon aria-hidden className="text-muted-foreground size-3.5" />
        {preview.count > 1 ? t({ message: `${preview.count} photos` }) : t`Photo`}
      </span>
    );
  return <>{preview.text}</>;
}
