// 前台正停在哪条私信（SIGLA-2143）：私信页可见时登记、不可见即撤；前台通知处理器据此让同一会话的推送不出横幅
//（正在读的消息不该再弹一次）。只存不透明 ID，不进持久层。同 `visibleBotThread`。
export interface VisibleDmConversation {
  readonly userId: string;
  readonly conversationId: string;
}

let visible: VisibleDmConversation | null = null;

/** 登记当前可见的会话；返回撤销函数（只撤自己登记的那一条）。 */
export function showDmConversation(conversation: VisibleDmConversation): () => void {
  visible = conversation;
  return () => {
    if (visible === conversation) visible = null;
  };
}

export function isDmConversationVisible(userId: string, conversationId: string): boolean {
  return visible !== null && visible.userId === userId && visible.conversationId === conversationId;
}
