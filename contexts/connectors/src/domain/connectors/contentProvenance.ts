import type { ModelMessage } from "ai";

import { APP_RECORD_TEXT_PREFIXES, isCompactionPreludeText } from "@sigla/agent-tooling";

import { stringsIn, type ContentProvenance } from "./inertContent";

// 惰性内容检查的「原样出现过」依据（ADR-0292 §6，SIGLA-2395）：这一步发给模型的上下文里，所有者消息（user 角色的文本，含 Routine 的
// task、页面附件说明）与第三方来源内容（只认 `isSourceTool` 认可的读 tool 结果）。模型自己写的文字都不算——模型拼出来的 URL 正是要挡的：
// - assistant 文字、摘要前置（模型写的复述）、插回历史的审批回执与账本（user 角色，但内容回显模型提的意图）；
// - 写 tool / propose tool 的结果（`awaiting_approval` 回显模型给的入参）、线程回读、执行端（模型能先写后读）由调用方的 `isSourceTool` 排除。
// 摘要把被压缩走的原文换成了模型的复述，故压缩前出现过、此刻只在摘要里的 URL 不算出现过（fail-closed：转人审）。

export function contentProvenanceOf(
  messages: readonly ModelMessage[],
  isSourceTool: (toolName: string) => boolean,
): ContentProvenance {
  const ownerTexts: string[] = [];
  const toolTexts: string[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      const texts =
        typeof message.content === "string"
          ? [message.content]
          : message.content.flatMap((part) => (part.type === "text" ? [part.text] : []));
      for (const text of texts) if (isOwnerText(text)) ownerTexts.push(text);
    } else if (message.role === "tool") {
      for (const part of message.content) {
        if (part.type === "tool-result" && isSourceTool(part.toolName)) {
          stringsIn(part.output, toolTexts);
        }
      }
    }
  }
  return { ownerTexts, toolTexts };
}

/** user 角色里真是所有者写的（不是应用插回的摘要 / 回执 / 账本）。 */
function isOwnerText(text: string): boolean {
  return (
    !isCompactionPreludeText(text) &&
    !APP_RECORD_TEXT_PREFIXES.some((prefix) => text.startsWith(prefix))
  );
}
