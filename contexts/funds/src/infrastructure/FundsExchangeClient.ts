import type { SessionWallet } from "@sigla/account";
import { createUncheckedWalletSigner } from "@sigla/account/server";
import { createExchangeClient, type NetworkConfig } from "@sigla/shared-kernel";

/** master wallet 发起资金 user-signed action 所需的结构性能力。 */
export type FundsActionWallet = SessionWallet;

/** Funds Movement 写路径共同消费的 Exchange client 最小接口。 */
export interface FundsExchange {
  sendAsset(params: {
    destination: `0x${string}`;
    // Core Token Send 的 Perps 腿用双空串 dex（`""` = 默认 USDC perp DEX），Spot 腿用 `"spot"`。
    sourceDex: "spot" | "";
    destinationDex: "spot" | "";
    token: string;
    amount: string;
    fromSubAccount: "";
  }): Promise<unknown>;
  withdraw3(params: { destination: `0x${string}`; amount: string }): Promise<unknown>;
  /** Unit 提现签的是这个 action（ADR-0145），不是 `sendAsset`——收款方是 Unit `/gen` 返回的 protocol address（ADR-0146）。 */
  spotSend(params: { destination: `0x${string}`; token: string; amount: string }): Promise<unknown>;
  sendToEvmWithData(params: {
    token: "USDC";
    amount: string;
    sourceDex: "spot" | "";
    destinationRecipient: `0x${string}`;
    addressEncoding: "hex";
    destinationChainId: number;
    gasLimit: number;
    data: "0x";
  }): Promise<unknown>;
  usdClassTransfer(params: { amount: string; toPerp: boolean }): Promise<unknown>;
}

/**
 * ⚠️ funds 私有的单调 nonce 源 —— 不传 nonceManager 的路径（internal transfer / Unit 提现）与提现的
 * `withdrawNonceTracker` 在用。
 *
 * `AccountContextValue.nextMasterNonce` 才是 master user-signed action 的共用源；这几条路径历史上
 * 没接它，于是同一 master 地址并存两个源。改接属签名链路（nonce 取值）行为变更，需大佬授权 +
 * testnet QA。
 */
let lastNonce = 0;

/** 资金 action 的默认 nonce：毫秒时间戳，同毫秒内严格递增。 */
export function nextFundsNonce(): number {
  const now = Date.now();
  lastNonce = now > lastNonce ? now : lastNonce + 1;
  return lastNonce;
}

export function createFundsExchange(
  network: NetworkConfig,
  wallet: FundsActionWallet,
  nonceManager: () => number = nextFundsNonce,
): FundsExchange {
  return createExchangeClient(network, {
    wallet: createUncheckedWalletSigner(wallet, network),
    nonceManager,
  });
}
