/**
 * SessionWallet → SDK `SigningWallet` 适配（自 hyperliquid-auth AuthSignerBridge 归位，ADR-0055）。
 *
 * 私钥永不离开托管方：只调 provider.request，签名值由钱包方计算后回传。
 * 返回对象满足 shared-kernel `SigningWallet` 签名 seam（signTypedData + getAddresses + getChainId）。
 */
import { verifyTypedData } from "viem";

import type { NetworkConfig, SigningWallet } from "@sigla/shared-kernel";

import { needsChainSwitch } from "../domain/walletCapabilities";
import { ContractWalletUnsupportedError, NonHexSignatureError } from "../domain/walletError";
import { ensureWalletChain } from "../infrastructure/ensureWalletChain";
import type { SessionWallet } from "./authPorts";

export type WalletOperationPhase = "switchingChain" | "awaitingSignature" | "submitting";

interface SignerOptions {
  readonly onPhase?: ((phase: WalletOperationPhase) => void) | undefined;
  readonly checkContractWallet: boolean;
}

function createSigner(
  wallet: SessionWallet,
  network: NetworkConfig,
  { onPhase, checkContractWallet }: SignerOptions,
): SigningWallet {
  return {
    async signTypedData(params): Promise<`0x${string}`> {
      const provider = await wallet.getEthereumProvider();
      if (needsChainSwitch(wallet)) {
        await ensureWalletChain(wallet, network.getChainId(), () => onPhase?.("switchingChain"));
      }
      onPhase?.("awaitingSignature");
      const sig = await provider.request({
        method: "eth_signTypedData_v4",
        params: [wallet.address, JSON.stringify(params)],
      });
      if (typeof sig !== "string" || !sig.startsWith("0x")) {
        throw new NonHexSignatureError();
      }
      const signature = sig as `0x${string}`;
      if (checkContractWallet) {
        const matchesMaster = await verifyTypedData({
          ...params,
          address: wallet.address,
          signature,
        });
        if (!matchesMaster) throw new ContractWalletUnsupportedError();
      }
      onPhase?.("submitting");
      return signature;
    },
    getAddresses(): Promise<`0x${string}`[]> {
      return Promise.resolve([wallet.address]);
    },
    getChainId(): Promise<number> {
      return Promise.resolve(network.getChainId());
    },
  };
}

export function createWalletSigner(
  wallet: SessionWallet,
  network: NetworkConfig,
  onPhase?: (phase: WalletOperationPhase) => void,
): SigningWallet {
  return createSigner(wallet, network, { onPhase, checkContractWallet: true });
}

/**
 * ⚠️ 不做合约钱包校验的 master signer —— 仅 staking / funds 的 user-signed 写在用。
 *
 * 这两条路径历史上自带一份不校验的 signer，与 vaults / account mode 分叉；补上校验会让合约钱包
 * 在客户端被拒，属签名链路行为变更，需大佬授权 + testnet QA。授权后删本函数、调用方改用
 * `createWalletSigner`。在此之前它只为把分叉收进同一个 module，不得新增调用方。
 */
export function createUncheckedWalletSigner(
  wallet: SessionWallet,
  network: NetworkConfig,
): SigningWallet {
  return createSigner(wallet, network, { checkContractWallet: false });
}
