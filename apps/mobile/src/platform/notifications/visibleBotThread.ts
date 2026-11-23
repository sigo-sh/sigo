// 前台正停在哪条 bot 线程（SIGLA-1663「App 在前台且正停在该线程时不弹横幅」）。Bot 线程在可见时登记、不可见即撤；
// 前台通知处理器据此决定 bot 推送要不要出系统横幅。只存不透明 ID，不进持久层。
export interface VisibleBotThread {
  readonly userId: string;
  readonly botId: string;
}

let visible: VisibleBotThread | null = null;

/** 登记当前可见的线程；返回撤销函数（只撤自己登记的那一条，后来者不受影响）。 */
export function showBotThread(thread: VisibleBotThread): () => void {
  visible = thread;
  return () => {
    if (visible === thread) visible = null;
  };
}

export function isBotThreadVisible(userId: string, botId: string): boolean {
  return visible !== null && visible.userId === userId && visible.botId === botId;
}
