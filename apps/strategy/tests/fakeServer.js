// cloudflare:test 用的 apps/server 替身：只实现 `SessionRpc.verifySession` / `lastSeenAt` 契约（同 apps/bot 的 tests/fakeServer.js）。
// 真入口由 apps/server 的 sessionRpc.integration.test.ts 覆盖；这里固定 token → 身份。
import { WorkerEntrypoint } from "cloudflare:workers";

const SESSIONS = {
  ["a".repeat(43)]: {
    userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    walletAddress: "0x" + "a".repeat(40),
    sessionId: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaa1",
    client: "mobile",
  },
  // 同一个用户的手机与 web 两个会话：实盘的恢复 / 换版本只接受手机（SIGLA-2047）
  ["c".repeat(43)]: {
    userId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    walletAddress: "0x" + "c".repeat(40),
    sessionId: "cccccccc-cccc-4ccc-cccc-ccccccccccc1",
    client: "mobile",
  },
  ["e".repeat(43)]: {
    userId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    walletAddress: "0x" + "c".repeat(40),
    sessionId: "cccccccc-cccc-4ccc-cccc-ccccccccccc2",
    client: "web",
  },
  // 实盘仓位偏差的 HTTP 用例（SIGLA-2048）：另起一个所有者，免得和前面用例的实盘部署撞币
  ["f".repeat(43)]: {
    userId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    walletAddress: "0x" + "f".repeat(40),
    sessionId: "ffffffff-ffff-4fff-ffff-fffffffffff1",
    client: "mobile",
  },
  // 实盘下单结果不明的 HTTP 用例（SIGLA-2049）
  ["g".repeat(43)]: {
    userId: "99999999-9999-4999-8999-999999999999",
    walletAddress: "0x" + "9".repeat(40),
    sessionId: "99999999-9999-4999-9999-999999999991",
    client: "mobile",
  },
  // 实盘委托失效的 HTTP 用例（SIGLA-2050）
  ["h".repeat(43)]: {
    userId: "77777777-7777-4777-8777-777777777777",
    walletAddress: "0x" + "7".repeat(40),
    sessionId: "77777777-7777-4777-7777-777777777771",
    client: "mobile",
  },
  ["b".repeat(43)]: {
    userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    walletAddress: "0x" + "b".repeat(40),
    sessionId: "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbb1",
    client: "web",
  },
};

/** 推送 Queue 收到的消息体（本替身同时是推送 Queue 的消费者，SIGLA-1879）：outbox 信封 `{ id, topic, payload, trace }`（SIG-122）。 */
const pushed = [];
/** 测试设定的「用户最近一次用 App 的时刻」；没设 = 刚刚。 */
const lastSeen = new Map();

/**
 * 契约外的字段（ADR-0319 §4 宽进）：会话出参多带它，模拟「server 先发、多了一个字段」——strategy 经 `createRpcClient` 按
 * `sessionRpcContract` 宽松解析，剥掉不拒，全部用例照常通过即证明。
 */
const NEWER_SERVER_FIELD = { addedByNewerServer: "ignored-by-tolerant-reader" };

// 线上契约 = `@sigla/users/contract` 的 `sessionRpcContract`（SIG-73）：每个方法收一个对象入参。
export class SessionRpc extends WorkerEntrypoint {
  // 末位 `_trace` = 调用方的 TraceCarrier（ADR-0317 §4，SIG-56），替身不用。
  async verifySession({ bearer }, _trace) {
    // 固定 token：模拟 server 侧 USER_DB 不可用。
    if (bearer === "d".repeat(43)) throw new Error("USER_DB_UNAVAILABLE");
    const session = SESSIONS[bearer];
    return session ? { ...session, ...NEWER_SERVER_FIELD } : null;
  }

  async lastSeenAt({ userId }, _trace) {
    return lastSeen.get(userId) ?? new Date(Date.now()).toISOString();
  }

  /** 测试专用：设定某用户最近一次用 App 的时刻（ISO）。 */
  async setLastSeen(userId, at) {
    lastSeen.set(userId, at);
  }

  /** 测试专用：推送 Queue 收到的全部意图（信封里的载荷）。 */
  async pushedIntents() {
    return pushed.map((body) => body.payload);
  }

  /** 测试专用：推送 Queue 收到的全部信封。 */
  async pushedEnvelopes() {
    return pushed;
  }
}

export default {
  fetch() {
    return new Response(null, { status: 404 });
  },
  async queue(batch) {
    for (const message of batch.messages) {
      pushed.push(message.body);
      message.ack();
    }
  },
};
