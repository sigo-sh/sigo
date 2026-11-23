// ⌘K 的 Groups 结果行（ADR-0284 §4，SIGLA-2301；照稿 `web-command-groups`，SIGLA-2319）：头像 + 群名 +
// Official（只给运营群）/ Joined 字样 + 成员数；右侧近 24h 消息数，为 0 时给最后活跃时间。
// See all 与 Traders 的原地展开不同，直接进带查询词的群目录页（ADR-0284 §5）。
import { msg, ph } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Users } from "lucide-react";

import type { GroupDiscoveryEntry } from "@sigla/social";
import {
  groupDiscoveryActivityOf,
  groupDiscoveryAvatarOf,
  groupDiscoveryOfficialChip,
} from "@sigla/social/shell";
import { cn } from "@sigla/uikit/lib/utils";
import { CommandItem } from "@sigla/uikit/ui/command";

import { SidebarGroupAvatar } from "@/layout/sidebar/SidebarGroupAvatar";
import { useMinuteNow, useShortAge } from "@/platform/social/shortAge";

import { COMMAND_ITEM_CLASS, CommandIconSlot } from "./CommandListRows";

const CHIP_CLASS = "text-caption bg-fill-2 rounded-control shrink-0 px-1.5";

export function CommandGroupRow({
  group,
  onSelect,
}: {
  readonly group: GroupDiscoveryEntry;
  readonly onSelect: () => void;
}) {
  const { i18n } = useLingui();
  const nowMs = useMinuteNow();
  const shortAge = useShortAge();
  const activity = groupDiscoveryActivityOf(group);
  return (
    <CommandItem
      value={`group:${group.groupId}`}
      data-testid={`command-group-${group.groupId}`}
      onSelect={onSelect}
      className={COMMAND_ITEM_CLASS}
    >
      <SidebarGroupAvatar
        view={groupDiscoveryAvatarOf(group)}
        size={22}
        ringClassName="ring-modal"
      />
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden whitespace-nowrap">
        <span className="truncate">{group.name}</span>
        {groupDiscoveryOfficialChip(group) && (
          <span className={cn(CHIP_CLASS, "text-info font-medium")}>
            <Trans>Official</Trans>
          </span>
        )}
        {group.joined && (
          <span className={cn(CHIP_CLASS, "text-muted-foreground")}>
            <Trans>Joined</Trans>
          </span>
        )}
        <span className="text-label text-muted-foreground">
          <Plural value={group.memberCount} one="# member" other="# members" />
        </span>
      </span>
      <span
        className="text-caption text-muted-foreground min-w-[52px] shrink-0 text-right"
        data-testid={`command-group-activity-${group.groupId}`}
      >
        {activity.kind === "messages24h" ? (
          <Plural value={activity.count} one="# message · 24h" other="# messages · 24h" />
        ) : (
          i18n._(msg({ message: `Active ${ph({ time: shortAge(activity.at, nowMs) })} ago` }))
        )}
      </span>
    </CommandItem>
  );
}

export function SeeAllGroupsRow({ onSelect }: { readonly onSelect: () => void }) {
  return (
    <CommandItem
      value="groups:see-all"
      data-testid="command-groups-see-all"
      onSelect={onSelect}
      className={COMMAND_ITEM_CLASS}
    >
      <CommandIconSlot icon={Users} />
      <span className="text-muted-foreground truncate">
        <Trans>See all groups</Trans>
      </span>
    </CommandItem>
  );
}
