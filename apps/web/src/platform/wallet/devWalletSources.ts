/**
 * DEV-only 自动登录源。master 与 agent 在组合根独立选择；总闸关闭时两者都为 null。
 * 生产构建的 `import.meta.env.DEV` 是编译期常量 false，整条本地私钥分支会被 tree-shake。
 */
import { createWalletClient, hexToBigInt, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrumSepolia, hyperliquidEvmTestnet } from "viem/chains";

import type { AgentSource, LocalWalletTransactionRequest, SessionWallet } from "@sigla/account";

import { platformRuntime } from "@/boot/platformRuntime";
import {
  createDevAgentSource,
  createLocalWalletSource,
  deriveDevAgentPrivateKey,
} from "@/platform/auth/dev/localWalletSource";
import { appNetwork } from "@/platform/shell/env";

const PRIVATE_KEY_RE = /^0x[0-9a-fA-F]{64}$/;

function readFlag(value: unknown): boolean {
  return value === "1" || value === "true";
}

export const devAutoAuthEnabled: boolean =
  import.meta.env.DEV && readFlag(import.meta.env["VITE_DEV_AUTO_AUTH"]);

let cachedPrivateKey: Hex | null | undefined;

function readPrivateKey(): Hex | null {
  if (cachedPrivateKey !== undefined) return cachedPrivateKey;
  if (!devAutoAuthEnabled) return null;

  const privateKey = import.meta.env["VITE_DEV_WALLET_PK"] as string | undefined;
  if (!privateKey) {
    cachedPrivateKey = null;
    return cachedPrivateKey;
  }
  if (!PRIVATE_KEY_RE.test(privateKey)) {
    console.warn(
      "[dev-wallet] DEV_WALLET_PK malformed (expected 0x + 64 hex); skipped auto-login.",
    );
    cachedPrivateKey = null;
    return cachedPrivateKey;
  }
  cachedPrivateKey = privateKey as Hex;
  return cachedPrivateKey;
}

/** DEV master 源；与 agent 源独立求值。 */
export function getDevMasterSource(): SessionWallet | null {
  const devPrivateKey = readPrivateKey();
  if (!devPrivateKey) return null;
  // AppAuthProviders 是 AppRoot 的静态依赖，模块求值早于 AppRoot 顶层的 network seed。
  // DEV master 必须先按构建目标播种，不能要求 fresh origin 预先持有 sigla.network。
  platformRuntime.network.seedDefaultNetwork(appNetwork);
  // 下面的发交易客户端只接 testnet 两条链；mainnet 不给 DEV 私钥发链上交易。
  if (platformRuntime.network.getCurrentNetwork() !== "testnet") {
    return createLocalWalletSource(devPrivateKey);
  }
  const account = privateKeyToAccount(devPrivateKey);
  // testnet 资金写只有两条链：HyperEVM（Core↔EVM transfer）与 Arbitrum Sepolia（USDC 充值，
  // CCTP / Legacy Bridge 的签名活路径 QA，ADR-0155）。
  const hyperEvmClient = createWalletClient({
    account,
    chain: hyperliquidEvmTestnet,
    transport: http(platformRuntime.network.getHyperEvmRpcUrl()),
  });
  const arbitrumClient = createWalletClient({
    account,
    chain: arbitrumSepolia,
    transport: http(platformRuntime.network.getRpcUrl()),
  });
  const sendTransaction = ({
    chainId,
    to,
    value,
    data,
  }: LocalWalletTransactionRequest): Promise<Hex> => {
    const transaction = {
      to,
      ...(value === undefined ? {} : { value: hexToBigInt(value) }),
      ...(data === undefined ? {} : { data }),
    };
    if (chainId === hyperliquidEvmTestnet.id) return hyperEvmClient.sendTransaction(transaction);
    if (chainId === arbitrumSepolia.id) return arbitrumClient.sendTransaction(transaction);
    throw new Error(
      `DEV master transaction requires HyperEVM ${hyperliquidEvmTestnet.id} or Arbitrum Sepolia ${arbitrumSepolia.id}`,
    );
  };
  // custody `local`（ADR-0207 §7）：DEV master 是本机私钥直签，不是外部钱包、也不是配对手机。
  return createLocalWalletSource(devPrivateKey, { sendTransaction });
}

/** DEV users 会话的 SIWE 签名口（SIGLA-1840）：只交出地址与 personal_sign，私钥不出本模块。 */
export function getDevLoginSigner(): {
  readonly address: string;
  readonly signMessage: (message: string) => Promise<Hex>;
} | null {
  const devPrivateKey = readPrivateKey();
  if (!devPrivateKey) return null;
  const account = privateKeyToAccount(devPrivateKey);
  return { address: account.address, signMessage: (message) => account.signMessage({ message }) };
}

/** DEV AgentSource 适配器；确定性派生使 reload 后仍选中同一地址。 */
export function getDevAgentSource(): AgentSource | null {
  const devPrivateKey = readPrivateKey();
  if (!devPrivateKey) return null;
  const agentWallet = createLocalWalletSource(deriveDevAgentPrivateKey(devPrivateKey));
  return createDevAgentSource(agentWallet);
}
