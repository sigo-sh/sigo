/**
 * 本地私钥钱包源（DEV-only 自动登录 seam，ADR-0055 自 hyperliquid-auth 归位）。
 *
 * `createLocalWalletSource`（私钥→SessionWallet）已提升到 `@sigla/account` infra（DRY，与
 * mobile 外部钱包 agent 方案B 共用，ADR-0058）——此处仅 re-export 供 DEV 消费方沿用旧引入路径，
 * 外加 DEV 专属的 agent 私钥确定性派生。仅在 apps/web 壳层 `import.meta.env.DEV` 分支引用 →
 * 生产构建 tree-shake 掉（含 viem/accounts）。
 */
import { concatHex, keccak256, stringToHex, type Hex } from "viem";

import type { AgentSource, SessionWallet } from "@sigla/account";
import { createLocalWalletSource } from "@sigla/account/shell";
import { normalizeAddress } from "@sigla/shared-kernel";

export { createLocalWalletSource };

/**
 * 从 master 私钥确定性派生 dev agent 私钥（`keccak256(master ‖ label)`）。
 * 确定性 → 同一 master 每次 reload 得同一 agent 地址 → approveAgent 幂等
 * （agent 已 alive 时 AuthSession refresh 直接判 Ready，不重复签）。
 */
export function deriveDevAgentPrivateKey(masterPrivateKey: Hex): Hex {
  return keccak256(concatHex([masterPrivateKey, stringToHex("sigla-dev-agent")]));
}

/** DEV 腿的确定性 AgentSource：同一 master 每次刷新都选中同一把 agent。 */
export function createDevAgentSource(agentWallet: SessionWallet): AgentSource {
  let active = true;
  return {
    selectAgent: () => (active ? agentWallet : null),
    invalidateAgent: ({ agentAddress }) => {
      if (normalizeAddress(agentAddress) === normalizeAddress(agentWallet.address)) active = false;
      return Promise.resolve();
    },
    provisionAgent: () => {
      active = true;
      return Promise.resolve({ address: agentWallet.address });
    },
  };
}
