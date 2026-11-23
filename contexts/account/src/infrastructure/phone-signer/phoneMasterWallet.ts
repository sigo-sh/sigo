/**
 * 配对手机 → Web / 桌面 master 的 `SessionWallet`（ADR-0207 §1，custody `phone`）。
 *
 * 硬件钱包模型：浏览器照常构造 HL user-signed action（AuthSession / funds 不改），本句柄把 typed data 原样交给
 * `requestSignatures`——壳把它包成一条手机待签请求，手机金库策略表校验、原生确认面所见即所签、Face ID 后回传签名，
 * 浏览器自己提交 HL。浏览器从不接触 master 私钥。
 *
 * - `eth_signTypedData_v4`：一条单签请求（提现 / 转账…）。
 * - `nativeConfirmation.signTypedDataBatch`：一件事的整批一条请求（开启交易 = approveAgent + approveBuilderFee，
 *   手机一次 user presence），JS 确认门对它直通——确认面在手机上，不在浏览器里再确认一遍。
 * - 链上交易（`eth_sendTransaction` / CCTP 入金）：master 地址的外链资产只在手机上动用，本句柄不签，抛
 *   `PhoneSignerUnsupportedError`。
 * - Sigla Bot 委托授权：建立只在手机上发起并签（ADR-0217 §5，Web / 桌面走手机待签请求 SIGLA-1830），本句柄恒拒。
 *
 * 失败契约由 `requestSignatures` 的实现保证：手机拒绝 ⇒ viem `UserRejectedRequestError`（4001）。React-free。
 */
import type { Hex } from "viem";

import type { Address } from "@sigla/shared-kernel";
import type { TypedDataPayload } from "@sigla/wallet";

import type {
  EthereumProviderLike,
  NativeConfirmation,
  SessionWallet,
} from "../../application/authPorts";
import { answerChainRequest, parseTypedDataParams } from "../key-vault/vaultProvider";

/** 把一批 typed data 送到手机签，签名与入参同序返回。 */
export type PhoneSignatureRequester = (
  batch: readonly TypedDataPayload[],
) => Promise<readonly Hex[]>;

/** 配对手机签不了的请求（链上交易、非 HL user-signed 的 typed data 由请求方另行拒绝）。 */
export class PhoneSignerUnsupportedError extends Error {
  readonly kind = "phoneSignerUnsupported" as const;
  readonly method: string;

  constructor(method: string) {
    super(`Paired phone signer cannot handle ${method}`);
    this.name = "PhoneSignerUnsupportedError";
    this.method = method;
  }
}

export interface PhoneMasterWalletOptions {
  readonly address: Address;
  /** 展示名（如手机型号）；纯展示。 */
  readonly label: string;
  /** provider 初始报告的链 id；HL user-signed action 签 `signatureChainId` 域，与活动链无关。 */
  readonly chainId: number;
  readonly requestSignatures: PhoneSignatureRequester;
}

export function createPhoneMasterWallet({
  address,
  label,
  chainId,
  requestSignatures,
}: PhoneMasterWalletOptions): SessionWallet {
  const chain = { chainId };

  async function signBatch(batch: readonly TypedDataPayload[]): Promise<readonly Hex[]> {
    const signatures = await requestSignatures(batch);
    // 条数不符宁可整批作废，也不错位提交。
    if (signatures.length !== batch.length)
      throw new Error("PhoneMasterWallet: phone returned a mismatched batch");
    return signatures;
  }

  const nativeConfirmation: NativeConfirmation = {
    signTypedDataBatch: signBatch,
    sendCctpDeposit: () => Promise.reject(new PhoneSignerUnsupportedError("cctpDeposit")),
    signBotAgentApproval: () => Promise.reject(new PhoneSignerUnsupportedError("botAgentApproval")),
  };

  const provider: EthereumProviderLike = {
    async request({ method, params }) {
      if (method === "eth_signTypedData_v4") {
        const [signature] = await signBatch([parseTypedDataParams(params)]);
        return signature;
      }
      const answered = answerChainRequest(method, params, address, chain);
      if (answered) return answered.result;
      throw new PhoneSignerUnsupportedError(method);
    },
  };

  return {
    address,
    custody: "phone",
    label,
    nativeConfirmation,
    getEthereumProvider: () => Promise.resolve(provider),
    switchChain: (next) => {
      chain.chainId = next;
      return Promise.resolve();
    },
  };
}
