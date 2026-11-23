// 频道列表（SIGLA-2334，稿 `mobile-group-settings-channels`）：admin+，自建群；右上 + 新建，点一行编辑。
// 图标：# = 全体成员、锁 = 仅 staff 可见、喇叭 = 公告（仅 staff 可发），判定在内核 `groupChannelGlyph`。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { GroupChannelView } from "@sigla/social";
import { groupChannelGlyph } from "@sigla/social/shell";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Card, Header, Icon, Tag } from "../../../../ui";
import { GroupSettingsFrame, SettingsNote, SettingsScroll } from "./groupSettingsFrame";
import { useGroupSettingsNav } from "./groupSettingsHooks";

export function GroupChannelsScreen() {
  const { t } = useLingui();
  return (
    <GroupSettingsFrame testID="group-settings-channels-screen" title={t`Channels`}>
      {({ group }) => (
        <ChannelsBody groupId={group.groupId} channels={group.channels} archived={group.archived} />
      )}
    </GroupSettingsFrame>
  );
}

function ChannelsBody({
  groupId,
  channels,
  archived,
}: {
  readonly groupId: string;
  readonly channels: readonly GroupChannelView[];
  readonly archived: boolean;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const nav = useGroupSettingsNav(groupId);
  return (
    <>
      <Header
        title={t`Channels`}
        border={false}
        {...(archived
          ? {}
          : {
              rightIcons: [
                { name: "add", accessibilityLabel: t`New channel`, onPress: () => nav.channel() },
              ],
            })}
      />
      <SettingsScroll>
        <View className="gap-[7px]">
          <Card pad="none" radius="grouped" className="overflow-hidden">
            {channels.map((channel, index) => (
              <Pressable
                key={channel.channelId}
                testID={`group-settings-channel-${channel.channelId}`}
                accessibilityRole="button"
                accessibilityLabel={i18n._(msg({ message: `Edit #${ph({ name: channel.name })}` }))}
                disabled={archived}
                onPress={() => nav.channel(channel.channelId)}
                className="pl-gutter"
              >
                <View
                  className={`min-h-[60px] flex-row items-center gap-3 py-2.5 pr-gutter ${
                    index === channels.length - 1 ? "" : "border-b border-hair"
                  }`}
                >
                  <ChannelGlyphTile channel={channel} />
                  <View className="min-w-0 flex-1 gap-0.5">
                    <View className="flex-row items-center gap-1.5">
                      <Text className="text-body font-semibold text-foreground" numberOfLines={1}>
                        {channel.name}
                      </Text>
                      {channel.isDefault && <Tag>{t`Default`}</Tag>}
                    </View>
                    <Text className="text-label text-text-3">
                      {`${channel.audience === "staff" ? t`Staff only` : t`All members`} · ${
                        channel.postPolicy === "staff"
                          ? t`Only staff can post`
                          : t`Everyone can post`
                      }`}
                    </Text>
                  </View>
                  <Icon name="chevron-forward" size={17} color={colors.text3} />
                </View>
              </Pressable>
            ))}
          </Card>
          <SettingsNote>
            {t`The default channel can’t be deleted and is always visible to all members. Staff means moderators, admins and the owner.`}
          </SettingsNote>
        </View>
      </SettingsScroll>
    </>
  );
}

/** 30×30 圆角底块里的频道图标（稿 `fill-2` 底、muted 色）。 */
export function ChannelGlyphTile({ channel }: { readonly channel: GroupChannelView }) {
  const colors = useThemeColors();
  const glyph = groupChannelGlyph(channel);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="size-[30px] items-center justify-center rounded-lg bg-fill-2"
    >
      {glyph === "hash" ? (
        <Text className="text-body font-semibold text-muted-foreground">#</Text>
      ) : (
        <Icon
          name={glyph === "lock" ? "lock-closed-outline" : "megaphone-outline"}
          size={15}
          color={colors.mutedForeground}
        />
      )}
    </View>
  );
}
