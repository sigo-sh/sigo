// 点名 skill 进模型投影（SIGLA-2483，ADR-0307 §4.4）：每条带 `skillRefs` 的 user 消息在自己正文后多一段独立 text part，历史消息也一样。
// 同页面附件：只存在于投影，正文不落线程，也就不进摘要输入、账本原话核对、画像「亲口说」判定与线程回读索引。
import type { UIMessage } from "ai";

import type { SkillRef } from "@sigla/agent-tooling";

import {
  describeSkillMentionsForModel,
  skillRefsOfMetadata,
  type SkillMentionContent,
} from "../../skills/usage/skillMention";

/** 没有任何点名的 user 消息 → null（不替换现有投影）。`resolve` 按钉住的版本取内容，取不到返回 null（渲染 `[skill removed]`）。 */
export function historyWithSkillMentions(
  messages: readonly UIMessage[],
  resolve: (ref: SkillRef) => SkillMentionContent,
): UIMessage[] | null {
  let hasMention = false;
  const history = messages.map((message) => {
    if (message.role !== "user") return message;
    const refs = skillRefsOfMetadata(message.metadata);
    const text = describeSkillMentionsForModel(refs.map(resolve), message.id);
    if (text === null) return message;
    hasMention = true;
    return { ...message, parts: [...message.parts, { type: "text" as const, text }] };
  });
  return hasMention ? history : null;
}
