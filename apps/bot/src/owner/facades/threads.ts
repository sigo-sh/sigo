import { RpcTarget } from "cloudflare:workers";

import type { OwnerIdentity, OwnerKernel } from "../kernel/OwnerKernel";
import type { ArchiveThreadOutcome } from "../thinkRuntime";

/** 线程（核心）：聊天 WS 的一次性 ticket、冷归档搬家的内部入口。 */
export class ThreadsFacade extends RpcTarget {
  readonly #k: OwnerKernel;

  constructor(k: OwnerKernel) {
    super();
    this.#k = k;
  }

  /** 铸一次性 WS ticket（≤ 60 s，绑本所有者 + `botId`）；bot 不属于本所有者 → null。 */
  async issueWsTicket(identity: OwnerIdentity, botId: string): Promise<string | null> {
    const { db } = this.#k;
    this.#k.ensureOwner(identity);
    if (db.bots.get(botId) === null) return null;
    db.wsTickets.deleteExpired();
    return db.wsTickets.issue(botId, undefined, identity.sessionId);
  }

  /**
   * 冷归档搬家（SIGLA-2009，ADR-0242 §1）的内部入口：只做存储，生产上由压缩编排（`ThinkAgentRuntime.compaction`，SIGLA-2010）触发。不经 HTTP
   * 路由暴露给客户端；`throughMessageId` 缺省 = 守住切点约束时能搬的最远处。
   */
  async archiveThread(
    botId: string,
    throughMessageId?: string,
  ): Promise<ArchiveThreadOutcome | null> {
    const k = this.#k;
    k.purger.refuseIfPurged();
    const bot = k.db.bots.get(botId);
    return bot === null ? null : k.runtime.archiveThread(bot, throughMessageId);
  }
}
