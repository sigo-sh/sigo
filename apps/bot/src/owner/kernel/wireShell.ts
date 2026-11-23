import { BOT_WS_CLOSE } from "@sigla/bot/server";

import { botOutboxSinks } from "../../platform/outboxSinks";
import { serverRpc } from "../../platform/rpcClients";
import { BotRouter } from "../BotRouter";
import { DesktopNodeChannel } from "../desktopNodes";
import { OwnerPurge } from "../ownerPurge";
import { PushOutbox } from "../pushOutbox";
import { SessionConnections } from "../sessionConnections";
import type { OwnerKernel } from "./OwnerKernel";

/** DO 壳层的部件：推送 outbox、会话连接、硬删、桌面节点通道与 WS 路由（构造期即起，只拿懒引用）。 */
export function wireShell(k: OwnerKernel) {
  const { ctx, env } = k;
  const pushOutbox = new PushOutbox({
    sql: ctx.storage.sql,
    sinks: botOutboxSinks(env),
    arm: (atMs) => k.scheduler.pushOutbox.arm(atMs),
    disarm: () => k.scheduler.pushOutbox.disarm(),
    now: () => Date.now(),
  });
  const sessionConnections = new SessionConnections({
    sockets: k.webSockets,
    server: serverRpc(env),
    userId: () => k.ownerId(),
  });
  const purger = new OwnerPurge({
    ctx,
    destroyThreads: async () => {
      for (const bot of k.db.bots.list()) await k.runtime.destroyThread(bot);
    },
    // 归档在 R2（ADR-0328 §3）：按所有者前缀整个删，失败抛出整体重试（清空 DO 存储后就没有锚点了）
    destroyArchive: () => k.housekeeping.archiveStore().deleteOwner(),
    closeConnections: () => {
      for (const chat of k.chats.values()) chat.dispose();
      k.chats.clear();
      for (const connection of k.webSockets.getConnections()) {
        connection.close(BOT_WS_CLOSE.botDeleted, "OWNER_DELETED");
      }
    },
    armRetry: (at) => k.scheduler.lifecycle.arm(at),
    ownerId: () => k.ownerId(),
    // Channel（ADR-0306 §12，SIGLA-2473）：先按解绑处理——释放身份索引、告诉 Telegram，再删数据
    releaseChannel: () => k.channel.binding.releaseForPurge(),
    // 云电脑随所有者硬删一并销毁（SIGLA-2206，ADR-0254 §8）：实例、snapshot、R2 备份 / 产物 / 上传暂存、DO 存储。幂等；
    // 抛错就让硬删整体失败重试——不能留下一个还存着用户文件的云电脑。
    destroyComputer: () => env.COMPUTER.getByName(k.ownerId()).destroy(),
  });
  const desktopNodeChannel = new DesktopNodeChannel({
    sockets: k.webSockets,
    ctx,
    service: () => k.desktopNodes,
    publicKeyOf: (nodeId) => k.db.desktopNodes.get(nodeId)?.publicKey ?? null,
    appVersionOf: (nodeId) => k.db.desktopNodes.get(nodeId)?.appVersion ?? null,
    armSweep: () => k.scheduler.desktopSweeps.arm(),
  });
  const router = new BotRouter({
    webSockets: k.webSockets,
    consumeTicket: (ticket) => k.db.wsTickets.consumeWithSession(ticket),
    verifySession: (sessionId) =>
      serverRpc(env).verifySessionReference?.(k.ownerId(), sessionId) ??
      Promise.reject(new Error("Session service unavailable")),
    sessions: sessionConnections,
    botExists: (botId) => k.db.bots.get(botId) !== null,
    onConnected: (botId, connection) => k.threads.connected(botId, connection),
    handlerFor: (botId) => k.threads.chatHandlerFor(botId),
    desktopNodes: {
      admit: (nodeId, ticket) => k.desktopNodes.admit(nodeId, ticket),
      handlers: desktopNodeChannel.handlers,
    },
  });
  return { pushOutbox, sessionConnections, purger, desktopNodeChannel, router };
}
