import type { ToolNetwork } from "@sigla/agent-tooling";

// 云电脑启动参数（ADR-0256 §5–§6、ADR-0257 §9，规格 `docs/bot/computer.md`「账户上下文与无密钥不变量」）：容器 `start()` 的 env 只由
// 这一个函数产出，键名限 `COMPUTER_START_ENV_KEYS` 这份类型化白名单。会话 token、委托 key、KEK、attestation key 永不进入；单测
// 断言实际键 ⊆ 白名单、且不含任何 Worker secret binding 的名字。镜像里 `/etc/profile.d/sigla-env.sh` 把它们从 PID 1 的环境转给
// 每条 `bash -lc`（Dockerfile `ENV` / start env 都不进 exec，SIGLA-2192 FINDINGS §4）。

export const COMPUTER_START_ENV_KEYS = ["SIGLA_NETWORK", "SIGLA_ACCOUNT_ADDRESSES"] as const;
export type ComputerStartEnvKey = (typeof COMPUTER_START_ENV_KEYS)[number];
export type ComputerStartEnv = Readonly<Record<ComputerStartEnvKey, string>>;

/** 所有者的账户上下文：部署网络 + 已关联账户地址（脚本据此直接分析「我的持仓」）。 */
export interface ComputerAccountContext {
  readonly network: ToolNetwork;
  readonly accountAddresses: readonly string[];
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** 地址只收 EVM 地址形状（去重、转小写）；别的值一律不进容器。 */
export function buildComputerStartEnv(account: ComputerAccountContext): ComputerStartEnv {
  const addresses = [
    ...new Set(
      account.accountAddresses
        .filter((address) => ADDRESS.test(address))
        .map((address) => address.toLowerCase()),
    ),
  ];
  return {
    SIGLA_NETWORK: account.network,
    SIGLA_ACCOUNT_ADDRESSES: addresses.join(","),
  };
}
