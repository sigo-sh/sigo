/**
 * localWalletSource — 把一把本地私钥包成 `SessionWallet` 签名 seam（viem-only，平台中立，React-free）。
 *
 * 生产消费方：**web DEV 自动登录 seam**——testnet 私钥直接注入 master/agent 身份，不经手机跑真
 * AuthSession。（mobile 的 agent 已改住 wallet 密钥金库静默档、经 `createVaultSessionWallet`，ADR-0177。）
 *
 * 实现 EIP-1193 的**签名 + 链协商**面：`eth_signTypedData_v4` + accounts 探测 + `eth_chainId` /
 * `wallet_switchEthereumChain` / `wallet_addEthereumChain`；组合根可另注入 `eth_sendTransaction`
 * sender，供 web DEV master 走真实 RPC，未注入时仍 fail-fast。
 *
 * 🔴 **为什么要有链协商**：本地 key 能签任意链域，但**调用方不知道**——任何走 `ensureViemChain`
 * 的写路径（Polymarket 下单）第一句就是 `walletClient.getChainId()`。此前本
 * provider 对 `eth_chainId` 直接 throw ⇒ 写路径**死在链探测、连 HTTP 都发不出**，且报错被上层
 * 收敛成「Order failed. Please try again.」这种无信息文案（2026-07-21 由 prediction e2e 侦查撞出）。
 * 故如实模拟：报告当前链、`switch`/`add` 恒成功并记住新链——这是本地 key 的真实能力，不是测试后门。
 */
import { isAddress, isHex, numberToHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { asAddress, type Address } from "@sigla/shared-kernel/server";

import type { EthereumProviderLike, SessionWallet } from "../application/authPorts";

/**
 * 私钥 → 本地签名的 `SessionWallet`（`custody: "local"` —— 私钥由本机拿着：能静默签、
 * 无活动网络概念）。只作 agent / DEV 签名器：JS 内存里的私钥不证明人在场，不得当 master 装配
 *（master 的 `local` 只来自密钥金库确认档，见 `vaultSessionWallet`）。
 * provider 默认只解签名、accounts 与链协商；资金交易必须由组合根显式注入 sender。
 */
export interface LocalWalletSourceOptions {
  /**
   * provider 初始报告的链 id（`eth_chainId`）。默认 `1`。
   * 本地 key 签任意链，故初值不重要——`wallet_switchEthereumChain` 恒成功并覆盖它。
   */
  readonly chainId?: number;
  /**
   * 可选的本地交易广播 seam。默认不提供，保持 agent 只签名、不具备资金写能力；
   * web DEV master 由组合根注入当前网络的 RPC sender。
   */
  readonly sendTransaction?: (request: LocalWalletTransactionRequest) => Promise<Hex>;
}

export interface LocalWalletTransactionRequest {
  readonly chainId: number;
  readonly from: Address;
  readonly to: Address;
  readonly value: Hex | undefined;
  readonly data: Hex | undefined;
}

function readTransactionRequest(
  params: readonly unknown[] | object | undefined,
  expectedFrom: Address,
): Omit<LocalWalletTransactionRequest, "chainId"> {
  const raw: unknown = Array.isArray(params) ? (params as readonly unknown[])[0] : undefined;
  if (raw === null || typeof raw !== "object") {
    throw new Error("createLocalWalletSource: invalid eth_sendTransaction params");
  }
  const transaction = raw as Record<string, unknown>;
  if (
    typeof transaction["from"] !== "string" ||
    !isAddress(transaction["from"]) ||
    transaction["from"].toLowerCase() !== expectedFrom.toLowerCase() ||
    typeof transaction["to"] !== "string" ||
    !isAddress(transaction["to"])
  ) {
    throw new Error("createLocalWalletSource: invalid eth_sendTransaction addresses");
  }
  const value = transaction["value"];
  const data = transaction["data"];
  if ((value !== undefined && !isHex(value)) || (data !== undefined && !isHex(data))) {
    throw new Error("createLocalWalletSource: invalid eth_sendTransaction hex data");
  }
  return {
    from: asAddress(transaction["from"]),
    to: asAddress(transaction["to"]),
    value,
    data,
  };
}

export function createLocalWalletSource(
  privateKey: Hex,
  options: LocalWalletSourceOptions = {},
): SessionWallet {
  const account = privateKeyToAccount(privateKey);
  // 当前链：由 `wallet_switchEthereumChain` 就地改写（本地 key 无「活动网络」的物理约束，恒可切）。
  let chainId = options.chainId ?? 1;
  const provider: EthereumProviderLike = {
    async request({ method, params }) {
      if (method === "eth_signTypedData_v4") {
        // createViemAgentWallet/createWalletSigner 传 params = [address, JSON.stringify(typedData)]；
        // 本地解回再用 viem 签。
        const raw: unknown = Array.isArray(params) ? params[1] : undefined;
        const typedData: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
        return account.signTypedData(typedData as Parameters<typeof account.signTypedData>[0]);
      }
      if (method === "eth_accounts" || method === "eth_requestAccounts") {
        return [account.address];
      }
      if (method === "eth_chainId") {
        return numberToHex(chainId);
      }
      if (method === "wallet_switchEthereumChain") {
        // EIP-3326：入参 `[{ chainId: "0x89" }]`；本地 key 无活动网络概念 ⇒ 恒成功、记住即可。
        const target: unknown = Array.isArray(params) ? params[0] : undefined;
        const raw = (target as { chainId?: unknown } | undefined)?.chainId;
        if (typeof raw === "string") chainId = Number.parseInt(raw, 16);
        return null; // EIP-3326 规定成功返回 null
      }
      if (method === "wallet_addEthereumChain") {
        return null; // 本地 key 无链注册表，视为已添加
      }
      if (method === "eth_sendTransaction" && options.sendTransaction) {
        return options.sendTransaction({
          chainId,
          ...readTransactionRequest(params, asAddress(account.address)),
        });
      }
      throw new Error(`createLocalWalletSource: unsupported method ${method}`);
    },
  };
  return {
    address: asAddress(account.address),
    custody: "local",
    label: "Local",
    getEthereumProvider: () => Promise.resolve(provider),
    switchChain: () => Promise.resolve(),
  };
}
