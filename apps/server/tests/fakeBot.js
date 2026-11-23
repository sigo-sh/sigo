// cloudflare:test 用的 apps/bot 替身：只实现会话撤销推送入口 `SessionRevokeRpc`（契约 `@sigla/bot/contract` 的 `sessionRevokeRpcContract`，对象入参，SIGLA-1906，ADR-0310 / ADR-0319）。
// 真入口由 apps/bot 的 sessionConnections.integration.test.ts 覆盖；这里记下收到的推送，并能被拨成「抛错」以验推送失败的兜底。
import { WorkerEntrypoint } from "cloudflare:workers";

/** 收到的推送（同一 isolate 内跨用例累积，测试按 userId 过滤）。 */
const closed = [];
let failing = false;

export class SessionRevokeRpc extends WorkerEntrypoint {
  // 末位 `trace` = 调用方的 TraceCarrier（ADR-0317 §4，SIG-56）：记下来供测试断言 trace 贯穿。
  async closeSessions({ userId, sessionIds }, trace) {
    if (failing) throw new Error("BOT_UNAVAILABLE");
    closed.push({ userId, sessionIds: [...sessionIds], trace });
  }

  /** 某所有者最近一次推送带来的 TraceCarrier。 */
  async lastTraceOf(userId) {
    return closed.findLast((entry) => entry.userId === userId)?.trace ?? null;
  }

  /** 某所有者收到的被关会话 id（按到达顺序拍平）。 */
  async closedSessionsOf(userId) {
    return closed.filter((entry) => entry.userId === userId).flatMap((entry) => entry.sessionIds);
  }

  async setFailing(value) {
    failing = value;
  }
}
