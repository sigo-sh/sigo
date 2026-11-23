import { deleteItemAsync } from "expo-secure-store";

/**
 * SIGLA-1654 旧用户会话键（`sigla.userSession.<network>.<address>`）的**删除**口（SIGLA-1631）。
 *
 * 旧存储按「网络 × master」分键，token 没有绑定 API origin，无法安全迁移到 users 控制器的
 * 「origin × 地址」记录里——故只删不读：日常登录不迁移、不续用，受影响用户重新登录一次。
 *
 * 删除由 `platform/users/userSessionSecureStore` 的移除 / 清理边界调用：任何**明确结束本机身份**
 * 的路径都会用它（显式退出 / 移除 / 重置会等到结果，401 / 本地过期尽力调用）；任一键删失败
 * 向上抛，显式退出据此保持「本机还没退出」并可重试，移除 / 重置据此如实反馈没清干净。
 */
const LEGACY_SESSION_KEY_PREFIX = "sigla.userSession.";
const LEGACY_SESSION_NETWORKS = ["testnet", "mainnet"] as const;

export async function removeLegacyUserSessionTokens(address: string): Promise<void> {
  const wallet = address.trim().toLowerCase();
  const results = await Promise.allSettled(
    LEGACY_SESSION_NETWORKS.map((network) =>
      deleteItemAsync(`${LEGACY_SESSION_KEY_PREFIX}${network}.${wallet}`),
    ),
  );
  const failures = results.flatMap((result) =>
    result.status === "rejected" ? [result.reason as unknown] : [],
  );
  if (failures.length > 0)
    throw new AggregateError(failures, "Failed to clear legacy user sessions from secure storage");
}
