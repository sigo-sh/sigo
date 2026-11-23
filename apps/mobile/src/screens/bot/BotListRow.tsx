// Bot 列表一行（SIGLA-1680，稿 `mobile-bot` / `mobile-bot-sheet-context` / `mobile-bot-sheet-delete`）：
// 头像 52 + 名字（静音带图标）+ 时间 + 2 行最后一条消息预览 + 未读点；
// 模型 key 失效（所有者全部 bot 停跑）时预览位换成红字原因（此时不画未读点）。
// 左滑露出 Mute / Delete，长按出上下文菜单 Mute / Edit / Delete；删除一律先过系统 action sheet 确认。
import { Text, useWindowDimensions, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useSetBotMuted, type BotView } from "@sigla/bot";

import { notify } from "../../platform/feedback/feedback";
import { formatListTimestamp } from "../../platform/format/listTimestamp";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import type { UserSessionMetadata } from "../../platform/users/userSessionAccess";
import { Card, ContextMenu, Icon, SwipeActions, type ContextMenuAction } from "../../ui";
import { BotAvatar } from "./BotAvatar";
import { useConfirmDeleteBot } from "./chat/editor/useConfirmDeleteBot";

type RowAction = "mute" | "edit" | "delete";

export function BotListRow({
  bot,
  session,
  pausedReason,
  onEdit,
  onPress,
  onPressIn,
}: {
  bot: BotView;
  session: UserSessionMetadata;
  /** 模型 key 失效的红字原因（null = 正常）。 */
  pausedReason: string | null;
  /** 长按菜单「Edit bot」：打开编辑表单（sheet 归列表所在屏）。 */
  onEdit: () => void;
  onPress: () => void;
  /** 按下即意图预取线程（ADR-0229 §1）；对话槽失效时不传（点行去修，不进对话）。 */
  onPressIn?: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const { width } = useWindowDimensions();
  const setMuted = useSetBotMuted(session);
  const { confirmDelete } = useConfirmDeleteBot(session);
  const reason = pausedReason;
  const muted = bot.notificationsMuted;
  const name = bot.name;
  const timeLabel =
    bot.lastMessageAt === null
      ? null
      : formatListTimestamp({
          iso: bot.lastMessageAt,
          locale: i18n.locale,
          yesterdayLabel: t`Yesterday`,
        });

  const toggleMute = () =>
    setMuted.mutate(
      { botId: bot.botId, muted: !muted },
      {
        onError: () =>
          notify(t`Couldn’t change notifications for this bot. Please try again.`, "error"),
      },
    );

  const menuActions: ReadonlyArray<ContextMenuAction<RowAction>> = [
    muted
      ? { key: "mute", label: t`Unmute notifications`, systemImage: "bell" }
      : { key: "mute", label: t`Mute notifications`, systemImage: "bell.slash" },
    { key: "edit", label: t`Edit bot`, systemImage: "square.and.pencil" },
    { key: "delete", label: t`Delete bot`, systemImage: "trash", tone: "short" },
  ];
  const onMenuAction = (key: RowAction) => {
    if (key === "mute") toggleMute();
    else if (key === "edit") onEdit();
    else confirmDelete(bot);
  };

  const testID = `bot-row-${bot.botId}`;
  return (
    <SwipeActions
      testID={`${testID}-swipe`}
      actions={[
        {
          key: "mute",
          label: muted ? t`Unmute` : t`Mute`,
          icon: muted ? "notifications-outline" : "notifications-off-outline",
          tone: "info",
          onPress: toggleMute,
        },
        {
          key: "delete",
          label: t`Delete`,
          icon: "trash-outline",
          tone: "short",
          onPress: () => confirmDelete(bot),
        },
      ]}
    >
      <ContextMenu
        testID={testID}
        title={name}
        actions={menuActions}
        onAction={onMenuAction}
        onPress={onPress}
        onPressIn={onPressIn}
        preview={
          // 浮起预览（稿 `mobile-bot-sheet-context`）：左右各留 16，预览不截断
          <Card pad="md" className="flex-row gap-[12px]" style={{ width: width - 32 }}>
            <BotAvatar avatar={bot.avatar} size={52} />
            <View className="min-w-0 flex-1 gap-[4px]">
              <Text className="text-title font-bold text-foreground">{name}</Text>
              {reason !== null && <Text className="text-body text-short">{reason}</Text>}
            </View>
          </Card>
        }
      >
        <View
          accessibilityLabel={i18n._(msg({ message: `Open ${ph({ name })}` }))}
          // 度量照稿写 px（NativeWind inlineRem=14）；底色压住左滑露出的动作键
          className="flex-row items-start gap-[12px] bg-background px-[16px] pt-[10px]"
        >
          <BotAvatar avatar={bot.avatar} size={52} />
          <View className="min-w-0 flex-1 gap-[2px] pb-[10px]">
            <View className="flex-row items-center gap-[6px]">
              <View className="min-w-0 flex-1 flex-row items-center gap-[5px]">
                <Text numberOfLines={1} className="shrink text-title font-bold text-foreground">
                  {name}
                </Text>
                {muted && (
                  <Icon
                    testID={`${testID}-muted`}
                    accessibilityLabel={t`Notifications muted`}
                    name="notifications-off-outline"
                    size={13}
                    color={colors.text3}
                  />
                )}
              </View>
              {timeLabel !== null && (
                <Text testID={`${testID}-time`} className="text-label text-text-3">
                  {timeLabel}
                </Text>
              )}
            </View>
            <View className="min-h-[38px] flex-row items-start gap-[8px]">
              {reason !== null ? (
                <Text
                  testID={`${testID}-paused`}
                  numberOfLines={2}
                  className="min-w-0 flex-1 text-body text-short"
                >
                  {reason}
                </Text>
              ) : (
                <Text
                  testID={`${testID}-preview`}
                  numberOfLines={2}
                  className="min-w-0 flex-1 text-body text-muted-foreground"
                >
                  {bot.lastMessagePreview ?? ""}
                </Text>
              )}
              {bot.unread && reason === null && (
                <View
                  testID={`${testID}-unread`}
                  className="mt-[5px] size-[10px] shrink-0 rounded-full bg-primary"
                />
              )}
            </View>
          </View>
        </View>
      </ContextMenu>
    </SwipeActions>
  );
}
