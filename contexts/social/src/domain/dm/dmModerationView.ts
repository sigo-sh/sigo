// 私信消息的运营处置按观看者折叠（SIGLA-2344，ADR-0283 §5 / ADR-0282 §5）：
//  * removed：双方都只见墓碑（正文、卡片、附件、表情清空），申诉成立前数据仍留在会话 DO 里；
//  * held：作者照见原文（壳另显「待审核」标记），对方只见「待审核」占位。
// 运营审核上下文不折叠（运营要看原文），不经这里。
import type { ChannelMessageView } from "../value-objects/channelSyncProtocol";

export function foldDmMessageForViewer(
  message: ChannelMessageView,
  viewerId: string,
): ChannelMessageView {
  if (message.moderation === undefined) return message;
  if (message.moderation === "held" && message.senderId === viewerId) return message;
  return {
    ...message,
    body: null,
    cardRef: null,
    cardPayloadJson: null,
    reactions: [],
    attachments: [],
    entities: [],
  };
}

/** 一批按观看者折叠。 */
export function foldDmMessagesForViewer(
  messages: readonly ChannelMessageView[],
  viewerId: string,
): ChannelMessageView[] {
  return messages.map((message) => foldDmMessageForViewer(message, viewerId));
}

/** 这位观看者能不能读到这条的图片（媒体读路由用）：删除后谁都不能，待审只有作者能。 */
export function dmMessageMediaVisibleTo(
  moderation: "visible" | "held" | "removed",
  senderId: string,
  viewerId: string,
): boolean {
  if (moderation === "visible") return true;
  return moderation === "held" && senderId === viewerId;
}

/**
 * 两壳画私信气泡时的处置显示态（相对观看者，SIGLA-2344）：
 *  * `removed`：运营删除——按墓碑画，文案「Removed by a moderator」；
 *  * `heldPlaceholder`：对方的待审消息——正文已在服务端折叠，气泡给「审核中」占位；
 *  * `heldMine`：我自己被标待审、还没撤回——原文照画，气泡下多一行「Under review」；
 *  * `visible`：无处置。
 */
export type DmModerationDisplay = "visible" | "removed" | "heldPlaceholder" | "heldMine";

export function dmModerationDisplayOf(
  item: {
    readonly moderation?: "visible" | "held" | "removed" | undefined;
    readonly senderId: string;
    readonly unsent: boolean;
  },
  viewerId: string,
): DmModerationDisplay {
  if (item.moderation === "removed") return "removed";
  if (item.moderation !== "held") return "visible";
  if (item.senderId !== viewerId) return "heldPlaceholder";
  return item.unsent ? "visible" : "heldMine";
}
