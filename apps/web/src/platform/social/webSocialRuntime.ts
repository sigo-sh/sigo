// web 壳向 `@sigla/social` 注入的私信客户端（ADR-0252 §16 / §19，SIGLA-2134）：apps/server 的 origin、users 会话 access token
// 现读（只在内存，过期静默刷新，ADR-0249）、HTTP 401 收口。浏览器自带 `fetch` / `WebSocket`，desktop 渲染进程同一份。
import { createInfoClient } from "@sigla/shared-kernel";
import type { SocialClientOptions, SocialRuntimeDeps } from "@sigla/social";
import {
  createGroupSpeakerPositionReader,
  createSocialDmClient,
  createSocialGroupClient,
} from "@sigla/social/shell";
import { sessionAccessFailureOf, settleRejectedSession } from "@sigla/users/shell";

import { platformRuntime } from "@/boot/platformRuntime";

import { webBotStore } from "../bot/webBotRuntime";
import { apiBaseUrl } from "../shell/env";
import { webUserSession } from "../users/webUserSession";

async function readAccessToken(): Promise<string | null> {
  if (webUserSession.session.snapshot().userId === null) return null;
  try {
    return await webUserSession.session.readAccessToken();
  } catch (error) {
    // 会话已失效 / 换了人 → 当作未登录；临时失败（离线）原样抛，连接层按退避重试。
    if (sessionAccessFailureOf(error) !== null) return null;
    throw error;
  }
}

const clientOptions: SocialClientOptions = {
  origin: () => apiBaseUrl ?? window.location.origin,
  readAccessToken,
  onUnauthorized: () => {
    void settleRejectedSession(webUserSession.session).catch(() => undefined);
  },
};

export const webSocialRuntime: SocialRuntimeDeps = {
  dm: createSocialDmClient(clientOptions),
  // 群聊（SIGLA-2289）：同一份 origin / 会话凭据；分片 WS 另用领来的票据。
  groups: createSocialGroupClient(clientOptions),
  // 发言者持仓徽章（SIGLA-2295）：按地址直连 HL 读，60 秒缓存 / 并发上限在 reader 里。
  speakerPositions: createGroupSpeakerPositionReader(createInfoClient(platformRuntime.network)),
  // 私信会话副本（ADR-0252 第 17 条）：与 Bot 线程副本共库共钥，登出 / 换账户一次清全部
  replica: webBotStore?.dmReplica ?? null,
  // 群频道副本（ADR-0365 §3 / SIG-244）：同一份存储，按来源绑到 `group`
  groupReplica: webBotStore?.groupReplica ?? null,
};
