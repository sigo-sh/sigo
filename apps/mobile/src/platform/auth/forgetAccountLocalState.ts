import { forgetVaultAgentKeysWith } from "@sigla/account/shell";
import { asAddress } from "@sigla/shared-kernel";

import { agentKeyIndex, keyVault } from "../key-vault/keyVault";
import { stopAccountNotifications } from "../notifications/nativeNotifications";
import { forgetUserSessions } from "../users/forgetUserSessions";
import { purgeLegacyAgentKeys } from "./legacyAgentKeys";

/**
 * 各条本机清理独立执行；通知凭据不可用不能阻断密钥删除或账户移除。
 *
 * SIGLA-1631：该地址的用户资料会话（token + 内存中的本人资料）也在这里清。清理失败与通知
 * 失败同档收集——本机没清干净要如实反馈，但绝不阻塞密钥删除；远端撤销失败不进入这里。
 * 用户会话的权威只有一条（users 控制器 + 安全存储）；旧 `platform/user-session` 的
 * 「网络 × 地址」键由 `forgetUserSessions` 一并删除，不再单列第二条清理路径。
 */
export async function forgetAccountLocalState(address: string): Promise<void> {
  const results = await Promise.allSettled([
    stopAccountNotifications(address),
    forgetVaultAgentKeysWith({ keyVault, index: agentKeyIndex, masterAddress: asAddress(address) }),
    purgeLegacyAgentKeys([address]),
    forgetUserSessions(address),
  ]);
  const failures = results.flatMap((result) =>
    result.status === "rejected" ? [result.reason as unknown] : [],
  );
  if (failures.length > 0)
    throw new AggregateError(failures, "Failed to clear local account state");
}
