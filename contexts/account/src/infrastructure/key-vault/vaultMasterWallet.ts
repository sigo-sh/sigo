/**
 * wallet 密钥金库里的确认档 key → 本地钱包 master 的 `SessionWallet`（ADR-0177 · SIGLA-1504）。
 *
 * 每一次 master 签名都经金库唯一的确认档入口 `confirmAndSign`：原生整屏确认面渲染 Rust preview → 一次 user presence
 * → 签名只针对确认面展示过的内容（父票 SIGLA-1492 决策 1 / 3 / 16）。故本句柄带 `nativeConfirmation`，JS 确认门对它
 * 直通，不再亮 RN 确认面。
 *
 * - `eth_signTypedData_v4`：单步批（提现 / 转账 / staking / 账户模式 / 桌面关联授权…）。
 * - `eth_sendTransaction`：确认**前**读链定下 nonce（pending）/ gas / fee，完整 unsigned tx 作单步批签名，再广播。
 *   广播失败（fee 涨了等）原样抛出、不自动重签——重试即重新确认（决策 3）。
 * - `nativeConfirmation.signTypedDataBatch`：多签的一件事一面确认（开启交易的两道授权）。
 * - `nativeConfirmation.sendCctpDeposit`：CCTP 入金意图（决策 13），EIP-3009 授权由原生生成、不出原生。
 * - `nativeConfirmation.signBotAgentApproval`：Sigla Bot 委托授权（SIGLA-1828）——附 attestation 的 approveAgent
 *   [+ approveBuilderFee] 一面确认，验签与登记表在原生。
 *
 * 金库失败映射：用户取消 ⇒ viem `UserRejectedRequestError`（4001，`classifyWalletError` 归 userRejected）；
 * 策略拒签 ⇒ `SigningPolicyRejectedError`。React-free。
 */
import { isAddress, isHex, numberToHex, UserRejectedRequestError, type Hex } from "viem";

import { normalizeAddress, type Address } from "@sigla/shared-kernel";
import type {
  BatchRequester,
  BatchStep,
  BatchStepSignature,
  KeyVault,
  SignedEvmTransaction,
} from "@sigla/wallet";
import { KeyVaultError } from "@sigla/wallet/server";

import type {
  EthereumProviderLike,
  NativeConfirmation,
  SessionWallet,
} from "../../application/authPorts";
import { SigningPolicyRejectedError } from "../../domain/walletError";
import { answerChainRequest, parseTypedDataParams, type VaultChainState } from "./vaultProvider";

/** 一笔待签交易的调用部分（`eth_sendTransaction` 入参去掉链机械字段）。 */
export interface VaultTransactionCall {
  readonly from: Address;
  readonly to: Address;
  readonly value: bigint;
  readonly data: Hex;
}

/** 确认前读链定下的发送者状态：pending nonce 与 EIP-1559 fee。 */
export interface VaultSenderState {
  readonly nonce: number;
  readonly maxFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
}

/** 金库交易的链端口：确认前读链、签名后广播。实现见 `createViemVaultTransactionGateway`。 */
export interface VaultTransactionGateway {
  readSenderState(chainId: number, from: Address): Promise<VaultSenderState>;
  /** 估 gas（含余量）。 */
  estimateGas(chainId: number, call: VaultTransactionCall): Promise<bigint>;
  /** 广播 EIP-2718 已签名交易，返回 tx hash。 */
  broadcast(chainId: number, rawTransaction: Hex): Promise<Hex>;
}

export interface VaultMasterWalletOptions {
  readonly label: string;
  /** provider 初始报告的链 id；金库签任意链域，切链恒成功并记住。 */
  readonly chainId: number;
  readonly transactions: VaultTransactionGateway;
  /** 电脑发来的待签请求的非签名上下文（ADR-0250 §5）：每次确认都随批递给原生，标注「电脑上报」。 */
  readonly requester?: BatchRequester;
}

/**
 * CCTP 入金交易的 gas 上限。授权签名在原生生成，确认前没有可估的 calldata，故用定值：Arbitrum One 上
 * `batchDepositForBurnWithAuth` 实测 gasUsed ≈ 176k（L1 分量 < 1k，2026-10-18 抽样 11 笔），取约 1.7 倍余量。
 * 实付按 gasUsed 计，余量不增加用户成本；Rust 侧另有 1M 上限兜底。
 */
export const CCTP_DEPOSIT_GAS_LIMIT = 300_000n;

/** `eth_sendTransaction` 入参 → 调用部分。`from` 必须是本 key、`chainId`（若带）必须是当前链，否则不签。 */
function readTransactionCall(
  params: readonly unknown[] | object | undefined,
  signer: Address,
  chainId: number,
): VaultTransactionCall {
  const raw: unknown = Array.isArray(params) ? (params as readonly unknown[])[0] : undefined;
  if (raw === null || typeof raw !== "object") {
    throw new Error("VaultMasterWallet: invalid eth_sendTransaction params");
  }
  const tx = raw as Record<string, unknown>;
  const { from, to, value, data } = tx;
  const requestedChain = tx["chainId"];
  if (
    typeof from !== "string" ||
    !isAddress(from) ||
    normalizeAddress(from) !== normalizeAddress(signer) ||
    typeof to !== "string" ||
    !isAddress(to)
  ) {
    throw new Error("VaultMasterWallet: invalid eth_sendTransaction addresses");
  }
  if ((value !== undefined && !isHex(value)) || (data !== undefined && !isHex(data))) {
    throw new Error("VaultMasterWallet: invalid eth_sendTransaction hex data");
  }
  if (requestedChain !== undefined && requestedChain !== numberToHex(chainId)) {
    throw new Error("VaultMasterWallet: eth_sendTransaction chainId mismatch");
  }
  return {
    from: normalizeAddress(from),
    to: normalizeAddress(to),
    value: value === undefined ? 0n : BigInt(value),
    data: data ?? "0x",
  };
}

function typedDataSignature(step: BatchStepSignature | undefined): Hex {
  if (step?.kind !== "typedData")
    throw new Error("VaultMasterWallet: expected a typed data signature");
  return step.signature;
}

function signedTransaction(step: BatchStepSignature | undefined): SignedEvmTransaction {
  if (step?.kind !== "transaction")
    throw new Error("VaultMasterWallet: expected a signed transaction");
  return step;
}

export function createVaultMasterWallet(
  keyVault: KeyVault,
  address: Address,
  options: VaultMasterWalletOptions,
): SessionWallet {
  const { transactions } = options;
  const chain: VaultChainState = { chainId: options.chainId };

  /** 一次原生确认签完整批；金库失败映射成调用方认得的错误。 */
  async function confirm(batch: readonly BatchStep[]): Promise<readonly BatchStepSignature[]> {
    let signatures: readonly BatchStepSignature[];
    try {
      signatures = await keyVault.confirmAndSign(address, batch, options.requester);
    } catch (error) {
      if (error instanceof KeyVaultError && error.code === "ERR_VAULT_USER_CANCELED") {
        throw new UserRejectedRequestError(error);
      }
      if (error instanceof KeyVaultError && error.code === "ERR_VAULT_POLICY_REJECTED") {
        throw new SigningPolicyRejectedError(error.detail, { cause: error });
      }
      throw error;
    }
    // 整批同序交回是金库契约；条数不符宁可整批作废，也不错位提交 / 广播。
    if (signatures.length !== batch.length) {
      throw new Error("VaultMasterWallet: confirmAndSign returned a mismatched batch");
    }
    return signatures;
  }

  async function sendTransaction(call: VaultTransactionCall): Promise<Hex> {
    const chainId = chain.chainId;
    const [sender, gas] = await Promise.all([
      transactions.readSenderState(chainId, address),
      transactions.estimateGas(chainId, call),
    ]);
    const [step] = await confirm([
      {
        kind: "evmTransaction",
        transaction: { chainId, to: call.to, value: call.value, data: call.data, gas, ...sender },
      },
    ]);
    return transactions.broadcast(chainId, signedTransaction(step).rawTransaction);
  }

  const nativeConfirmation: NativeConfirmation = {
    async signTypedDataBatch(batch) {
      const signatures = await confirm(
        batch.map((typedData) => ({ kind: "typedData" as const, typedData })),
      );
      return signatures.map(typedDataSignature);
    },
    async sendCctpDeposit({ chainId, amount, maxFee }) {
      const sender = await transactions.readSenderState(chainId, address);
      const [step] = await confirm([
        {
          kind: "cctpDepositIntent",
          intent: { chainId, amount, maxFee, gas: CCTP_DEPOSIT_GAS_LIMIT, ...sender },
        },
      ]);
      return transactions.broadcast(chainId, signedTransaction(step).rawTransaction);
    },
    async signBotAgentApproval({ approval, attestation, builderFee }) {
      const signatures = await confirm([
        { kind: "botAgentApproval", typedData: approval, attestation },
        ...(builderFee === null ? [] : [{ kind: "typedData" as const, typedData: builderFee }]),
      ]);
      return {
        approval: typedDataSignature(signatures[0]),
        builderFee: builderFee === null ? null : typedDataSignature(signatures[1]),
      };
    },
  };

  const provider: EthereumProviderLike = {
    async request({ method, params }) {
      if (method === "eth_signTypedData_v4") {
        const [step] = await confirm([
          { kind: "typedData", typedData: parseTypedDataParams(params) },
        ]);
        return typedDataSignature(step);
      }
      if (method === "eth_sendTransaction") {
        return sendTransaction(readTransactionCall(params, address, chain.chainId));
      }
      const answered = answerChainRequest(method, params, address, chain);
      if (answered) return answered.result;
      throw new Error(`VaultMasterWallet: unsupported method ${method}`);
    },
  };

  return {
    address,
    custody: "local",
    label: options.label,
    nativeConfirmation,
    getEthereumProvider: () => Promise.resolve(provider),
    switchChain: (next) => {
      chain.chainId = next;
      return Promise.resolve();
    },
  };
}
