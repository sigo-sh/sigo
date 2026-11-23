// 嵌入预览的成员态（ADR-0284 §1，SIGLA-2299）：预览响应与身份无关，主按钮是「加入」还是「打开」
// 由客户端拿本人收件箱里的群条目合成——一个群一行，@ 数就是条目的提及数。
import type { GroupRole } from "../social.types";
import type { GroupInboxEntryView } from "../value-objects/groupInboxProtocol";
import { groupMentionCount } from "./groupInboxView";

export interface MarketGroupMembership {
  /** 我已是成员（收件箱里有这个群的条目且没退出）。 */
  readonly joined: boolean;
  readonly role: GroupRole | null;
  /** 未读 @ 数（加入后主按钮旁显示）。 */
  readonly mentionCount: number;
}

const NOT_JOINED: MarketGroupMembership = { joined: false, role: null, mentionCount: 0 };

export function marketGroupMembershipOf(
  entries: readonly GroupInboxEntryView[],
  groupId: string | null,
): MarketGroupMembership {
  if (groupId === null) return NOT_JOINED;
  const entry = entries.find((candidate) => candidate.groupId === groupId);
  if (entry === undefined) return NOT_JOINED;
  return { joined: true, role: entry.role, mentionCount: groupMentionCount(entry) };
}
