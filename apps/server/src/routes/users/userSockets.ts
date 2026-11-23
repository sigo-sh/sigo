/**
 * users 的两条 WebSocket 升级（契约门豁免，SIG-228）：升级握手由 DO 接管、回 101，不是 JSON 端点，不走 `mountEndpoint`。
 *
 *   GET /pairings/:pairingId/socket   Web 可休眠 WebSocket（子协议带密钥）等配对状态（只有状态，不带账户信息）
 *   GET /me/sign-requests/socket      待签实时通道（子协议带 Bearer）：手机收新请求，电脑收结局
 *
 * 挂在 `userRoutes` 上、先于两组契约路由注册（`/me/sign-requests/socket` 要先于 `/:requestId` 命中）。
 */
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { verifySession } from "@sigla/users/server";

import type { ServerEnv } from "../../bindings";
import { pairingStub } from "./pairing/pairingRoutes";
import {
  INBOX_CLIENT_HEADER,
  INBOX_IP_HASH_HEADER,
  INBOX_SESSION_HEADER,
} from "./sign-requests/signInboxRpc";
import { networkHash, signInbox } from "./sign-requests/signRequestRoutes";
import { BEARER_WS_PROTOCOL, socketCredential, upgradeResponse } from "./socketProtocol";
import { userMethodGate, userRuntime } from "./userHttp";

export const userSocketRoutes = new Hono<ServerEnv>();

function requireUpgrade(header: string | undefined): void {
  if (header?.toLowerCase() !== "websocket")
    throw new HTTPException(426, { message: "UPGRADE_REQUIRED" });
}

userSocketRoutes.all("/pairings/:pairingId/socket", userMethodGate("GET"), async (c) => {
  requireUpgrade(c.req.header("Upgrade"));
  return upgradeResponse(await pairingStub(c).stub.fetch(c.req.raw));
});

userSocketRoutes.all("/me/sign-requests/socket", userMethodGate("GET"), async (c) => {
  requireUpgrade(c.req.header("Upgrade"));
  const token = socketCredential(c.req.raw.headers, BEARER_WS_PROTOCOL);
  if (!token) throw new HTTPException(401, { message: "SESSION_INVALID" });
  const deps = userRuntime(c);
  const session = await verifySession(deps, token, c.get("nowMs"));
  if (!session?.sessionId) throw new HTTPException(401, { message: "SESSION_INVALID" });
  const headers = new Headers(c.req.raw.headers);
  headers.set(INBOX_SESSION_HEADER, session.sessionId);
  headers.set(INBOX_CLIENT_HEADER, session.client);
  // 只认路由自己算的出口哈希：客户端自带的同名头一律丢掉，免得伪造「同网」。
  headers.delete(INBOX_IP_HASH_HEADER);
  const ipHash = await networkHash(c, deps);
  if (ipHash) headers.set(INBOX_IP_HASH_HEADER, ipHash);
  return upgradeResponse(
    await signInbox(c.env, session.userId).fetch(new Request(c.req.raw, { headers })),
  );
});
