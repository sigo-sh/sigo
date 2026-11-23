// Bot 聊天卡片的纯形状（ADR-0365 §2 / SIG-242）：卡片外壳与 tool part 的调用 id 只写一遍，
// 能力 context 的解码仍由各壳（组合根）拼——核心不 import 能力 context（ADR-0327 §1 规则二）。
import type { UIMessage } from "ai";

import { isToolUIPart } from "@sigla/agent-tooling";

import type { BotChatCard } from "./chatView";

/** 一张卡片的纯形状：`kind` 带来源前缀，`payload` 由来源解码。 */
export function botChatCardOf(kind: string, payload: unknown): BotChatCard {
  return { kind, payload };
}

/** tool part 的调用 id；非 tool part = null（卡片按它挂到对应 part）。 */
export function botToolCallIdOf(part: UIMessage["parts"][number]): string | null {
  if (!isToolUIPart(part)) return null;
  return part.toolCallId;
}
