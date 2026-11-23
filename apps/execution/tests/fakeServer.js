// cloudflare:test 用的 apps/server 替身：只实现 `SessionRpc.verifySession` 契约（同 apps/bot / apps/strategy 的 tests/fakeServer.js），并顶替
// 交易执行环境外发事件 Queue（`EXECUTION_EVENTS`）的消费者——收到的信封留在内存里，测试经 `executionEvents()` 读出（真消费者是 apps/bot）。
import { WorkerEntrypoint } from "cloudflare:workers";

// 会话表沿用 apps/bot 的 tests/fakeServer.js 同名 token（委托 / 交易策略的集成测随 SIG-88 从 bot 搬来，断言不改）。
const SESSIONS = {
  // 钱包 0xaaaa…（无私钥）的手机会话：只签发、不签名；也是答卡用例的手机会话
  ["a".repeat(43)]: {
    userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    walletAddress: "0x" + "a".repeat(40),
    sessionId: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaa1",
    client: "mobile",
  },
  // 同一所有者的 web 会话：调松 / 解除 / 交回签名 / 批准交易都回 403 PHONE_REQUIRED
  ["b".repeat(43)]: {
    userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    walletAddress: "0x" + "a".repeat(40),
    sessionId: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaa2",
    client: "web",
  },
  // 钱包私钥已知（Hardhat #1）的手机会话
  ["f".repeat(43)]: {
    userId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    walletAddress: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    sessionId: "ffffffff-ffff-4fff-ffff-fffffffffff1",
    client: "mobile",
  },
  // 同一所有者的配对电脑（web）与手机会话
  ["9".repeat(43)]: {
    userId: "99999999-9999-4999-8999-999999999999",
    walletAddress: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    sessionId: "99999999-9999-4999-9999-999999999991",
    client: "web",
  },
  ["8".repeat(43)]: {
    userId: "99999999-9999-4999-8999-999999999999",
    walletAddress: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    sessionId: "99999999-9999-4999-9999-999999999992",
    client: "mobile",
  },
  // 策略部署来源的写（SIGLA-2041）专用所有者：钱包 = anvil #5
  ["s".repeat(43)]: {
    userId: "52525252-5252-4525-8525-525252525252",
    walletAddress: "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc",
    sessionId: "52525252-5252-4525-8525-525252525253",
    client: "mobile",
  },
  // 同一所有者的 web 会话（SIG-90：非手机会话批准开实盘 / 撤销实盘部署被拒）
  ["w".repeat(43)]: {
    userId: "52525252-5252-4525-8525-525252525252",
    walletAddress: "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc",
    sessionId: "52525252-5252-4525-8525-525252525254",
    client: "web",
  },
  // 写意图端口 / 交易审批结算（SIG-88，rpc/tradeExecution.integration.test.ts）专用所有者：钱包 = anvil #6；`u` 是同一所有者的 web 会话
  ["t".repeat(43)]: {
    userId: "61616161-6161-4616-8616-616161616161",
    walletAddress: "0x976EA74026E726554dB657fA54763abd0C3a0aa9",
    sessionId: "61616161-6161-4616-8616-616161616162",
    client: "mobile",
  },
  ["u".repeat(43)]: {
    userId: "61616161-6161-4616-8616-616161616161",
    walletAddress: "0x976EA74026E726554dB657fA54763abd0C3a0aa9",
    sessionId: "61616161-6161-4616-8616-616161616163",
    client: "web",
  },
  ["c".repeat(43)]: {
    userId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    walletAddress: "0x" + "c".repeat(40),
    sessionId: "cccccccc-cccc-4ccc-8ccc-ccccccccccc1",
    client: "web",
  },
};

/** 会话复验失效：被撤销的 token 回 null（模拟登出 / 撤销）。 */
const revoked = new Set();
/** Queue 收到的消息体（outbox 信封 `{ id, topic, payload, trace }`）。 */
const delivered = [];

export class SessionRpc extends WorkerEntrypoint {
  // 末位 `_trace` = 调用方的 TraceCarrier（ADR-0317 §4），替身不用。
  async verifySession({ bearer }, _trace) {
    // 固定 token：模拟 server 侧 USER_DB 不可用。
    if (bearer === "d".repeat(43)) throw new Error("USER_DB_UNAVAILABLE");
    if (revoked.has(bearer)) return null;
    return SESSIONS[bearer] ?? null;
  }

  /** 测试专用：撤销一个会话（之后 verifySession 回 null）。 */
  async revoke(bearer) {
    revoked.add(bearer);
  }

  /** 测试专用：Queue 收到的全部事件（信封里的载荷）。 */
  async executionEvents() {
    return delivered.map((body) => body.payload);
  }
}

export default {
  fetch() {
    return new Response(null, { status: 404 });
  },
  async queue(batch) {
    for (const message of batch.messages) {
      delivered.push(message.body);
      message.ack();
    }
  },
};
