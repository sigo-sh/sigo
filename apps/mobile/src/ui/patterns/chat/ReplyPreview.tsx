// 引用回复：气泡上方被引用的摘录（ReplyQuote）+ 输入框上方「正在回复」的可取消条。
import { Pressable, Text, View } from "react-native";

import type { ChatReplyRef } from "./chatTypes.ts";

/** 气泡上方的被引用摘录：目标已撤回 / 没加载到 → 占位文案。 */
export function ReplyQuote({
  reply,
  mine,
  unavailableLabel,
}: {
  readonly reply: ChatReplyRef;
  readonly mine: boolean;
  readonly unavailableLabel?: string;
}) {
  return (
    <View
      testID="chat-reply-quote"
      className={`max-w-[80%] border-l-2 border-line-hair py-0.5 pl-2 ${mine ? "items-end" : ""}`}
    >
      {reply.removed || reply.excerpt === null ? (
        <Text className="text-caption italic text-fg-subtle">
          {unavailableLabel ?? "Message unavailable"}
        </Text>
      ) : (
        <Text numberOfLines={2} className="text-caption text-fg-subtle">
          {reply.excerpt}
        </Text>
      )}
    </View>
  );
}

/** 输入框上方的「正在回复」条（可取消）。 */
export function ReplyPreview({
  authorName,
  excerpt,
  label,
  onCancel,
}: {
  readonly authorName: string;
  readonly excerpt: string | null;
  /** 固定文案（原位编辑时用「正在编辑」）；给定时替代「正在回复」那一句。 */
  readonly label?: string;
  readonly onCancel: () => void;
}) {
  const preview =
    label ??
    (excerpt === null
      ? "Message unavailable"
      : authorName === ""
        ? excerpt
        : `Reply to ${authorName}: ${excerpt}`);
  return (
    <View
      testID="chat-reply-preview"
      className="mx-gutter mb-2 flex-row items-center gap-2 rounded-lg border-l-2 border-line-hair bg-fill-regular px-3 py-2"
    >
      <Text numberOfLines={2} className="min-w-0 flex-1 text-caption text-fg-muted">
        {preview}
      </Text>
      <Pressable
        testID="chat-reply-cancel"
        accessibilityRole="button"
        accessibilityLabel="Cancel reply"
        onPress={onCancel}
        className="px-1"
      >
        <Text className="text-label text-accent">Cancel</Text>
      </Pressable>
    </View>
  );
}
