// 一条消息的长按动作菜单（统一聊天界面 ADR-0365 §4，mobile）：入口只按来源算好的 `actions` 显示，界面不判权限。
// 首行快捷表情 + 「+」开系统表情键盘；下面 Reply / Edit / 撤回 / 举报。只能删本地未送达记录时（`discard`）菜单里只有 Delete。
// 来源特有的菜单项（群：置顶 / staff 处置）由壳经 `menuExtras` 追加（web 同一形状）。内容放进屏持有的 `<Sheet>` 里。
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View, type TextInputInstance } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import type { IconName } from "../../foundation/iconName";
import { Icon } from "../../primitives/icon/Icon";
import { Input } from "../../primitives/input/Input";
import { SheetHeader } from "../sheet-header/SheetHeader";
import type { ChatAction, ChatReaction } from "./chatTypes";

/** 完整表情面板 = 系统表情键盘：一个只收首个表情字符的输入框，输入即反应并收起 sheet。 */
function firstEmojiOf(text: string): string | null {
  const chars = [...text.trim()];
  if (chars.length === 0) return null;
  let cluster = chars[0] ?? "";
  let index = 1;
  while (index < chars.length) {
    const char = chars[index] ?? "";
    const codePoint = char.codePointAt(0) ?? 0;
    // 变体选择符 / 肤色修饰跟在主码位后。
    if (
      codePoint === 0xfe0f ||
      codePoint === 0xfe0e ||
      (codePoint >= 0x1f3fb && codePoint <= 0x1f3ff)
    ) {
      cluster += char;
      index += 1;
      continue;
    }
    // ZWJ 组合（👨‍👩‍👧）把下一个码位一并并回。
    if (char === "\u200d" && index + 1 < chars.length) {
      cluster += char + (chars[index + 1] ?? "");
      index += 2;
      continue;
    }
    break;
  }
  return cluster;
}

export interface ChatMessageActionLabels {
  /** 撤回项（私信 Unsend…，群 Delete…）。 */
  readonly remove?: string;
  /** 举报作者项（群 Report @user…）。 */
  readonly reportAuthor?: string;
  /** 存为技能项（bot Save as skill）。 */
  readonly saveSkill?: string;
}

export function MessageActions({
  actions,
  reactions,
  quickReactions,
  labels,
  menuExtras,
  onAction,
  onReact,
  onClose,
}: {
  readonly actions: readonly ChatAction[];
  readonly reactions: readonly ChatReaction[];
  /** 首行快捷表情（来源给，两壳共用一份）。 */
  readonly quickReactions: readonly string[];
  readonly labels?: ChatMessageActionLabels;
  /** 来源特有的菜单项（群：置顶 / staff 处置）；`close` 收起菜单。 */
  readonly menuExtras?: (close: () => void) => ReactNode;
  readonly onAction: (action: ChatAction) => void;
  readonly onReact: (emoji: string) => void;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const [moreOpen, setMoreOpen] = useState(false);
  const [emojiDraft, setEmojiDraft] = useState("");
  const emojiInput = useRef<TextInputInstance | null>(null);
  useEffect(() => {
    if (moreOpen) emojiInput.current?.focus();
  }, [moreOpen]);
  const has = (action: ChatAction) => actions.includes(action);
  const run = (action: ChatAction) => {
    setMoreOpen(false);
    setEmojiDraft("");
    onClose();
    onAction(action);
  };
  const react = (emoji: string) => {
    setMoreOpen(false);
    setEmojiDraft("");
    onClose();
    onReact(emoji);
  };
  const namedReactions: Readonly<Record<string, string>> = {
    "👍": t`Like`,
    "❤️": t`Love`,
    "😂": t`Haha`,
    "😮": t`Wow`,
    "😢": t`Sad`,
    "🙏": t`Thanks`,
  };
  const reactionLabel = (emoji: string) =>
    namedReactions[emoji] ?? i18n._(msg({ message: `React with ${ph({ emoji })}` }));
  const activeOf = (emoji: string) =>
    reactions.some((reaction) => reaction.emoji === emoji && reaction.mine);
  const close = () => {
    setMoreOpen(false);
    setEmojiDraft("");
    onClose();
  };
  return (
    <>
      <SheetHeader title={<Trans context="message-noun">Message</Trans>} />
      <View className="gap-4 px-gutter pb-6">
        {has("discard") ? (
          <ActionGroup>
            <ActionRow
              testID="chat-action-discard"
              icon="trash-outline"
              label={t`Delete`}
              tone="destructive"
              onPress={() => run("discard")}
            />
          </ActionGroup>
        ) : (
          <>
            {has("react") && (
              <View className="flex-row justify-between">
                {quickReactions.map((emoji) => {
                  const active = activeOf(emoji);
                  return (
                    <Pressable
                      key={emoji}
                      testID={`chat-react-${emoji}`}
                      accessibilityRole="button"
                      accessibilityLabel={reactionLabel(emoji)}
                      accessibilityState={{ selected: active }}
                      onPress={() => react(emoji)}
                      className={`h-[44px] w-[44px] items-center justify-center rounded-full ${
                        active ? "border border-info/40 bg-info/10" : "bg-fill-2"
                      }`}
                    >
                      <Text className="text-title">{emoji}</Text>
                    </Pressable>
                  );
                })}
                <Pressable
                  testID="chat-more-reactions"
                  accessibilityRole="button"
                  accessibilityLabel={t`More reactions`}
                  accessibilityState={{ expanded: moreOpen }}
                  onPress={() => setMoreOpen((value) => !value)}
                  className="h-[44px] w-[44px] items-center justify-center rounded-full bg-fill-2"
                >
                  <Icon name="add" size={20} color={colors.mutedForeground} />
                </Pressable>
              </View>
            )}
            {has("react") && moreOpen && (
              <Input
                testID="chat-emoji-input"
                accessibilityLabel={t`More reactions`}
                inputRef={emojiInput}
                value={emojiDraft}
                onChangeText={(text) => {
                  setEmojiDraft(text);
                  const emoji = firstEmojiOf(text);
                  if (emoji !== null) react(emoji);
                }}
                className="bg-fill-2 h-[44px] rounded-full px-4 text-body text-foreground"
              />
            )}
            <ActionGroup>
              {has("copy") && (
                <ActionRow
                  testID="chat-action-copy"
                  icon="copy-outline"
                  label={t`Copy`}
                  onPress={() => run("copy")}
                />
              )}
              {has("save-skill") && (
                <ActionRow
                  testID="chat-action-save-skill"
                  icon="sparkles-outline"
                  label={labels?.saveSkill ?? t`Save as skill`}
                  onPress={() => run("save-skill")}
                />
              )}
              {has("reply") && (
                <ActionRow
                  testID="chat-action-reply"
                  icon="arrow-undo-outline"
                  label={t`Reply`}
                  onPress={() => run("reply")}
                />
              )}
              {has("edit") && (
                <ActionRow
                  testID="chat-action-edit"
                  icon="create-outline"
                  label={t`Edit`}
                  onPress={() => run("edit")}
                />
              )}
              {has("remove") && (
                <ActionRow
                  testID="chat-action-remove"
                  icon="trash-outline"
                  label={labels?.remove ?? t`Unsend…`}
                  tone="destructive"
                  onPress={() => run("remove")}
                />
              )}
              {has("report") && (
                <ActionRow
                  testID="chat-action-report"
                  icon="alert-circle-outline"
                  label={t`Report…`}
                  tone="destructive"
                  onPress={() => run("report")}
                />
              )}
              {has("report-author") && (
                <ActionRow
                  testID="chat-action-report-author"
                  icon="person-circle-outline"
                  label={labels?.reportAuthor ?? t`Report sender…`}
                  tone="destructive"
                  onPress={() => run("report-author")}
                />
              )}
            </ActionGroup>
            {menuExtras !== undefined && <ActionGroup>{menuExtras(close)}</ActionGroup>}
          </>
        )}
      </View>
    </>
  );
}

/** 一组动作：卡片底、行间发丝分隔（照稿）。 */
function ActionGroup({ children }: { readonly children: ReactNode }) {
  return <View className="overflow-hidden rounded-card bg-card">{children}</View>;
}

function ActionRow({
  testID,
  icon,
  label,
  tone = "default",
  onPress,
}: {
  readonly testID: string;
  readonly icon: IconName;
  readonly label: string;
  readonly tone?: "default" | "destructive";
  readonly onPress: () => void;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="border-hair min-h-[48px] flex-row items-center gap-3 border-b px-gutter"
    >
      <Icon
        name={icon}
        size={20}
        color={tone === "destructive" ? colors.short : colors.foreground}
      />
      <Text className={`text-body ${tone === "destructive" ? "text-short" : "text-foreground"}`}>
        {label}
      </Text>
    </Pressable>
  );
}
