/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 私信密钥拦截（SIGLA-2146，ADR-0252 §7）：切入点 1——真 workerd，两条真实 users 会话经 Worker 入口连会话 WS，
// 只断言用户看到的 RPC 结果。强证据（BIP39 校验和通过的 12 / 24 词、0x + 64 hex）拒收，相似内容照常发。
import { beforeEach, describe, expect, it } from "vitest";

import { resetUsers } from "../users/testing/pairingTestKit";
import {
  clientUlid,
  connectConversation,
  dmUser,
  follow,
  openDm,
  resetSocial,
  sendText,
  type DmUser,
} from "./testing/dmTestKit";

const TIMEOUT_MS = 30_000;

// 公开测试向量：BIP39 官方 abandon … about；Hardhat #0 私钥。绝不使用真实密钥。
const PUBLIC_MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const PUBLIC_PRIVATE_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

async function conversationOfPair(): Promise<{
  a: DmUser;
  b: DmUser;
  socket: Awaited<ReturnType<typeof connectConversation>>;
}> {
  const a = await dmUser({ established: true });
  const b = await dmUser({ established: true });
  await follow(a, b);
  await follow(b, a);
  const { conversationId } = await openDm(a, b);
  return { a, b, socket: await connectConversation(a, conversationId) };
}

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
});

describe("私信密钥强证据拦截", () => {
  it(
    "BIP39 校验和通过的 12 词被拒；正常消息照常送达",
    async () => {
      const { socket } = await conversationOfPair();
      expect(await sendText(socket.socket, PUBLIC_MNEMONIC)).toMatchObject({
        ok: false,
        error: "SECRET_IN_MESSAGE",
      });
      expect(await sendText(socket.socket, "gm")).toMatchObject({ ok: true });
      socket.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "0x + 64 hex 私钥被拒",
    async () => {
      const { socket } = await conversationOfPair();
      expect(await sendText(socket.socket, `my key ${PUBLIC_PRIVATE_KEY}`)).toMatchObject({
        ok: false,
        error: "SECRET_IN_MESSAGE",
      });
      socket.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "编辑成密钥同样被拒（不能先发正常消息再改）",
    async () => {
      const { socket } = await conversationOfPair();
      const sent = await sendText(socket.socket, "hello");
      expect(sent.ok).toBe(true);
      const seq = (sent.result as { message: { seq: number } }).message.seq;
      expect(await socket.socket.rpc("edit", { seq, body: PUBLIC_PRIVATE_KEY })).toMatchObject({
        ok: false,
        error: "SECRET_IN_MESSAGE",
      });
      socket.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "误报用例表：只是看起来像的内容都放行",
    async () => {
      const { socket } = await conversationOfPair();
      const nearMisses = [
        // 校验和不过的 12 / 24 词（全在 BIP39 词表）
        Array.from({ length: 12 }, () => "abandon").join(" "),
        Array.from({ length: 24 }, () => "abandon").join(" "),
        // 0x + 40 hex 公开地址
        "0xac0974bec39a17e36ba4a6b4d238ff944bacb478",
        // 长度不对的私钥形状
        "0x" + "a".repeat(63),
        "0x" + "a".repeat(65),
        // 漏了 0x 的 64 hex
        "a".repeat(64),
        // 不足 12 个 BIP39 词
        "abandon abandon abandon about",
      ];
      for (const body of nearMisses)
        expect(await sendText(socket.socket, body, clientUlid())).toMatchObject({ ok: true });
      socket.socket.close();
    },
    TIMEOUT_MS,
  );
});
