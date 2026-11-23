import type { SkillRef } from "@sigla/agent-tooling";
import type { BotChat, ChatAttachment } from "@sigla/bot";
import { botReplyDraftOf } from "@sigla/bot/shell";
import type { ChatMessageView } from "@sigla/chat-kernel";

import { hapticImpact } from "../../../../platform/haptics/haptics";

/** 发一条用户消息（输入栏 / 起手提示共用）：在途 / 未连上 / 额度耗尽锁住时不发；发出即给一次轻触感。返回是否发出。 */
export function sendMessage(
  chat: BotChat,
  text: string,
  locked: boolean,
  attachments: readonly ChatAttachment[] = [],
  skillMentions?: readonly SkillRef[],
  replyTo?: ChatMessageView | null,
): boolean {
  if (text === "" || locked || chat.busy || !chat.ready) return false;
  hapticImpact();
  chat.send(
    text,
    attachments,
    skillMentions,
    replyTo === null || replyTo === undefined ? undefined : botReplyDraftOf(replyTo),
  );
  return true;
}
