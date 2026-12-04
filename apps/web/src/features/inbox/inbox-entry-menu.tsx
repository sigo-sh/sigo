import type { InboxEntry, InboxMarkAction } from "@sigo/terminals/contract";
import { BellOff, Check, Clock, Ellipsis } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../ui/index.ts";
import type { ComputerScope } from "../environment/environment-api.ts";
import { markInbox } from "./inbox-api.ts";

// 侧栏 Inbox 条目菜单（IOSQuickReply 画板的长按菜单在 Web / 桌面上的对应）：标记已读、1 小时后提醒、
// 静音这个终端。标记存在环境上，结果经 Inbox 流回来，所有受信设备一致。

/** 记一次标记；失败时交给 `onError` 提示，不在本地先改样式。 */
export function applyMark(
  client: ComputerScope,
  entry: InboxEntry,
  action: InboxMarkAction,
  onError: () => void,
) {
  void markInbox(client, entry, action).catch(onError);
}

export function InboxEntryMenu({
  entry,
  onMark,
}: {
  entry: InboxEntry;
  onMark: (entry: InboxEntry, action: InboxMarkAction) => void;
}) {
  const { mark } = entry;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`More actions for ${entry.title}`}
        className="grid size-6 flex-none place-items-center rounded-capsule border-0 bg-transparent p-0 text-fg-subtle opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-fill-hover focus-visible:opacity-100 data-[state=open]:opacity-100"
      >
        <Ellipsis className="size-3.5" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={mark.read} onSelect={() => onMark(entry, "read")}>
          <Check aria-hidden="true" />
          Mark as read
        </DropdownMenuItem>
        {entry.group === "attention" && mark.snoozedUntil === null && (
          <DropdownMenuItem onSelect={() => onMark(entry, "snooze")}>
            <Clock aria-hidden="true" />
            Remind in 1 hour
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          variant={mark.muted ? "default" : "destructive"}
          onSelect={() => onMark(entry, mark.muted ? "unmute" : "mute")}
        >
          <BellOff aria-hidden="true" />
          {mark.muted ? "Unmute this terminal" : "Mute this terminal"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 静音标记：标题后的小铃铛，读屏读「已静音」。 */
export function MutedBadge() {
  return (
    <span className="flex flex-none items-center text-fg-subtle" title="Muted">
      <BellOff className="size-3" aria-hidden="true" />
      <span className="sr-only">Muted</span>
    </span>
  );
}
