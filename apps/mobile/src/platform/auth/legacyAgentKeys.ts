// 退役的 agent 私钥明文存储（ADR-0058 方案 B 的 expo-secure-store 键）的一次性清扫（ADR-0177，SIGLA-1482）。
//
// agent 改住金库静默档后，这些旧条目不再被读，但链上那把 `sigla-agent` 在到期前仍可下单——明文留在 Keychain
// 就是一把活的低权限交易 key。冷启对本机全部已保存账户扫一遍、账户移除时再扫该账户；删不存在的条目不算错。
// 存量清零（全体测试机都跑过一版）后删本文件（expo-secure-store 依赖仍有通知凭据与用户会话在用）。
import * as SecureStore from "expo-secure-store";

const KEY_PREFIX = "sigla.agentKey.";
const NETWORKS = ["mainnet", "testnet"] as const;

/** 旧键全集：按网络 `sigla.agentKey.<network>.<master>` + 更早的无网络 `sigla.agentKey.<master>`。 */
export function legacyAgentKeyNames(master: string): readonly string[] {
  const normalized = master.toLowerCase();
  return [
    ...NETWORKS.map((network) => `${KEY_PREFIX}${network}.${normalized}`),
    `${KEY_PREFIX}${normalized}`,
  ];
}

export async function purgeLegacyAgentKeys(masters: readonly string[]): Promise<void> {
  await Promise.all(
    masters.flatMap(legacyAgentKeyNames).map((key) => SecureStore.deleteItemAsync(key)),
  );
}
