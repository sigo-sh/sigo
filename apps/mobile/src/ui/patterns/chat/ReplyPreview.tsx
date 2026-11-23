// 引用回复（统一聊天界面 ADR-0365 §8，mobile）：气泡上方被引用的摘录（`ReplyQuote`）+ 输入框上方「正在回复」的可取消条。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ChatReplyRef } from "./chatTypes";

/** 气泡上方的被引用摘录：目标已撤回 / 没加载到 → 占位文案。 */
export function ReplyQuote({
  reply,
  mine,
  unavailableLabel,
}: {
  readonly reply: ChatReplyRef;
  readonly mine: boolean;
  /** 目标不可见时的文案（群：Original message deleted）；缺省 Message unavailable。 */
  readonly unavailableLabel?: string;
}) {
  const { t } = useLingui();
  return (
    <View
      testID="chat-reply-quote"
      className={`border-hair max-w-[80%] border-l-2 py-0.5 pl-2 ${mine ? "items-end" : ""}`}
    >
      {reply.removed || reply.excerpt === null ? (
        <Text className="text-caption italic text-text-3">
          {unavailableLabel ?? t`Message unavailable`}
        </Text>
      ) : (
        <Text numberOfLines={2} className="text-caption text-text-3">
          {reply.excerpt}
        </Text>
      )}
    </View>
  );
}

/** 输入框上方的「正在回复」条（可取消）。`excerpt` = 被回复消息的纯文字（没有 = 占位）。 */
export function ReplyPreview({
  authorName,
  excerpt,
  label,
  onCancel,
}: {
  readonly authorName: string;
  readonly excerpt: string | null;
  /** 固定文案（原位编辑时用 `Editing message`）；给定时替代「正在回复」那一句。 */
  readonly label?: string;
  readonly onCancel: () => void;
}) {
  const { t, i18n } = useLingui();
  return (
    <View
      testID="chat-reply-preview"
      className="border-hair bg-fill-2 mx-gutter mb-2 flex-row items-center gap-2 rounded-lg border-l-2 px-3 py-2"
    >
      <Text numberOfLines={2} className="min-w-0 flex-1 text-caption text-muted-foreground">
        {label ??
          (excerpt === null
            ? t`Message unavailable`
            : authorName === ""
              ? excerpt
              : i18n._(
                  msg({
                    message: `Replying to ${ph({ peerName: authorName })}: ${ph({ body: excerpt })}`,
                  }),
                ))}
      </Text>
      <Pressable
        testID="chat-reply-cancel"
        accessibilityRole="button"
        accessibilityLabel={t`Cancel reply`}
        onPress={onCancel}
        className="px-1"
      >
        <Text className="text-label text-info">{t`Cancel`}</Text>
      </Pressable>
    </View>
  );
}
