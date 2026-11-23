// 群页频道栏（SIGLA-2330，照 `mobile-group` / `mobile-group-announcements` 稿，ADR-0278 §6）：横滚胶囊，
// # = 全体可发；锁 = 只有 staff 可见；喇叭 = 公告频道（只有 staff 能发）。未读点只标「有新内容」，不计数。
// 派生（图标 / 是否标点 / 是否显示整条）在内核 `groupChannelBar`，这里只画；胶囊外观归 `PillTabs` 原语。
import { Text } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { GroupChannelGlyph, GroupChannelTab } from "@sigla/social";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon, PillTabs } from "../../../ui";

export function GroupChannelBar({
  tabs,
  value,
  onSelect,
}: {
  readonly tabs: readonly GroupChannelTab[];
  readonly value: string;
  readonly onSelect: (channelId: string) => void;
}) {
  const { t } = useLingui();
  const label = (tab: GroupChannelTab) =>
    [
      tab.name,
      tab.glyph === "lock" ? t`Staff only` : null,
      tab.glyph === "megaphone" ? t`Only staff can post` : null,
      tab.hasUnread ? t`New messages` : null,
    ]
      .filter((part) => part !== null)
      .join(" · ");
  return (
    <PillTabs<string>
      testID="group-channel-tabs"
      variant="solid"
      size="md"
      scrollable
      value={value}
      onChange={onSelect}
      options={tabs.map((tab) => ({
        value: tab.channelId,
        label: tab.name,
        accessibilityLabel: label(tab),
        leading: <GroupChannelGlyphMark glyph={tab.glyph} />,
        dot: tab.hasUnread,
      }))}
    />
  );
}

function GroupChannelGlyphMark({ glyph }: { readonly glyph: GroupChannelGlyph }) {
  const colors = useThemeColors();
  if (glyph === "hash")
    return (
      <Text accessible={false} className="text-body font-semibold text-text-3">
        #
      </Text>
    );
  return (
    <Icon
      name={glyph === "lock" ? "lock-closed-outline" : "megaphone-outline"}
      size={glyph === "lock" ? 13 : 14}
      color={colors.text3}
    />
  );
}
