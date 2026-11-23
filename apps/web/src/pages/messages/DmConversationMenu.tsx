// 私信页头部的「⋯」会话菜单（SIGLA-2148 定稿，稿 `web-dm`）：View profile / 静音三档 /
// Clear history… / Block @handle… / Report @handle…；危险项红色，点了都先确认。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Ban, Bell, BellOff, Flag, MoreHorizontal, Trash2, User } from "lucide-react";

import type { DmMuteDuration } from "@sigla/social";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";

export function DmConversationMenu({
  handle,
  muted,
  onViewProfile,
  onMute,
  onClearHistory,
  onBlock,
  onReport,
}: {
  /** `@leo`；没有用户名时退回显示名。 */
  readonly handle: string;
  readonly muted: boolean;
  readonly onViewProfile: () => void;
  readonly onMute: (duration: DmMuteDuration | null) => void;
  readonly onClearHistory: () => void;
  readonly onBlock: () => void;
  readonly onReport: () => void;
}) {
  const { t, i18n } = useLingui();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="small"
          iconOnly
          variant="ghost"
          data-testid="dm-conversation-menu"
          aria-label={t`Conversation actions`}
          className="text-muted-foreground hover:text-foreground size-7"
        >
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[220px]">
        <DropdownMenuItem data-testid="dm-menu-profile" onSelect={onViewProfile}>
          <User />
          {t`View profile`}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {muted ? (
          <DropdownMenuItem data-testid="dm-menu-unmute" onSelect={() => onMute(null)}>
            <BellOff />
            {t`Unmute`}
          </DropdownMenuItem>
        ) : (
          <>
            <DropdownMenuItem data-testid="dm-menu-mute-1h" onSelect={() => onMute("1h")}>
              <Bell />
              {t`Mute for 1 hour`}
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="dm-menu-mute-8h" onSelect={() => onMute("8h")}>
              <Bell />
              {t`Mute for 8 hours`}
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="dm-menu-mute-forever" onSelect={() => onMute("forever")}>
              <Bell />
              {t`Mute forever`}
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          data-testid="dm-menu-clear"
          onSelect={onClearHistory}
        >
          <Trash2 />
          {t`Clear history…`}
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" data-testid="dm-menu-block" onSelect={onBlock}>
          <Ban />
          <span className="min-w-0 flex-1 truncate">
            {i18n._(msg({ message: `Block ${ph({ handle })}…` }))}
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" data-testid="dm-menu-report" onSelect={onReport}>
          <Flag />
          <span className="min-w-0 flex-1 truncate">
            {i18n._(msg({ message: `Report ${ph({ handle })}…` }))}
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
