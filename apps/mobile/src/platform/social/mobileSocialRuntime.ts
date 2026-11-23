// mobile 壳向 `@sigla/social` 注入的平台差异（ADR-0252 §16 / §19，SIGLA-2135）：私信客户端（HTTP + 两条 WS，
// 凭据同手机待签通道）与私信会话的[[本地副本]]端口（ADR-0230，待发送队列杀进程不丢）。
// 装配根 `MobileRuntimeProvider` 把它绑到 `socialRuntimeSlot`。
import { createInfoClient } from "@sigla/shared-kernel";
import type { SocialClientOptions, SocialRuntimeDeps } from "@sigla/social";
import {
  createGroupSpeakerPositionReader,
  createSocialDmClient,
  createSocialGroupClient,
} from "@sigla/social/shell";
import { sessionAccessFailureOf, settleRejectedSession } from "@sigla/users/shell";

import { platformRuntime } from "../../boot/platformRuntime";
import { siglaApiOrigin } from "../api/siglaOrigins";
import { mobileEncryptedStore } from "../bot/mobileThreadReplica";
import { mobileUserSession } from "../users/mobileUserSession";

async function readAccessToken(): Promise<string | null> {
  if (!mobileUserSession.snapshot().sessionPresent) return null;
  try {
    return await mobileUserSession.readAccessToken();
  } catch (error) {
    // 会话已失效 / 换了人 → 当作未登录；临时失败（离线）原样抛，连接层按退避重试。
    if (sessionAccessFailureOf(error) !== null) return null;
    throw error;
  }
}

const clientOptions: SocialClientOptions = {
  origin: () => platformRuntime.api.getBaseUrl() ?? siglaApiOrigin(),
  readAccessToken,
  onUnauthorized: () => {
    void settleRejectedSession(mobileUserSession).catch(() => undefined);
  },
};

export const mobileSocialRuntime: SocialRuntimeDeps = {
  dm: createSocialDmClient(clientOptions),
  // 群聊（SIGLA-2289）：同一份 origin / 会话凭据；分片 WS 另用领来的票据。
  groups: createSocialGroupClient(clientOptions),
  // 发言者持仓徽章（SIGLA-2295）：按地址直连 HL 读，60 秒缓存 / 并发上限在 reader 里。
  speakerPositions: createGroupSpeakerPositionReader(createInfoClient(platformRuntime.network)),
  // 与 Bot 线程副本共库共钥：登出 / 换账户一次清全部
  replica: mobileEncryptedStore.dmReplica,
  // 群频道副本（ADR-0365 §3 / SIG-244）：同一份存储，按来源绑到 `group`
  groupReplica: mobileEncryptedStore.groupReplica,
  // 群资料快照（离线门，SIG-246）：断网冷启动进频道用上次成功的群视图兜底
  groupViewSnapshot: mobileEncryptedStore.groupViewSnapshot,
};
