/**
 * AuthSession 的出入站 ports（ADR-0055）。壳层用结构化类型对接：
 * Web 喂配对手机 master + 设备 agent（ADR-0207），mobile 喂金库 master + 静默档 agent（ADR-0177）；
 * info/exchange 缺省走 shared-kernel hl-acl。
 */
import type { Hex } from "viem";

import type { Address, SigningWallet } from "@sigla/shared-kernel";
import type { BotAgentAttestation, TypedDataPayload } from "@sigla/wallet";

import type { WalletCustody } from "../domain/walletCapabilities";

/** EIP-1193 风格 provider 的最小接口（结构性兼容 viem `custom` transport）。 */
export interface EthereumProviderLike {
  request(args: { method: string; params?: readonly unknown[] | object }): Promise<unknown>;
}

/**
 * SessionWallet —— 发布语言里的钱包形状（唯一钱包形状，取代旧 SiglaWallet/WalletSource 双轨）。
 * 下游（web account/funds 消费方）只准消费这些成员；签名器实现细节不出壳层适配器。
 */
export interface SessionWallet {
  readonly address: Address;
  /**
   * 托管形态判别式（唯一真源，由壳适配层填）。**读法一律走 `walletCapabilities` 的具名谓词**
   * （`signsSilently` / `needsChainSwitch` / `canExportPrivateKey` / `canSpendOutsideApp`），不在调用点裸比较。
   */
  readonly custody: WalletCustody;
  /** 钱包展示名（"Sigla App" / "Local"…）。**纯展示，禁任何分支逻辑读它**。 */
  readonly label: string;
  getEthereumProvider(): Promise<EthereumProviderLike>;
  switchChain(chainId: number): Promise<void>;
  /**
   * 可选能力：签名器自带原生确认面（本地钱包 master = 密钥金库确认档，SIGLA-1504）。有它的 master 不经 JS 确认门——
   * provider 上的每一签都是一面原生确认 + 一次 user presence 的单步批；多签的一件事与 CCTP 入金意图经它整批确认。
   */
  readonly nativeConfirmation?: NativeConfirmation;
}

/** CCTP 入金意图里调用方给的部分；nonce / gas / fee 由签名器在确认前读链定下。 */
export interface CctpDepositRequest {
  /** Arbitrum chainId（42161 / 421614）。 */
  readonly chainId: number;
  /** 入金额（USDC 最小单位）。 */
  readonly amount: bigint;
  /** Circle fast transfer 费上限（USDC 最小单位）。 */
  readonly maxFee: bigint;
}

/**
 * 原生 WYSIWYS 确认面 + 原子批签（父票 SIGLA-1492 决策 1 / 13 / 16）：确认前交出整批完整 payload，原生渲染、
 * 一次 user presence、一次签完；任一步过不了签名策略 ⇒ 不亮确认面、整批拒（`SigningPolicyRejectedError`）。
 * 用户取消 ⇒ viem `UserRejectedRequestError`（4001）。
 */
export interface NativeConfirmation {
  /** 一面确认签完整批 typed data（1–4 份），签名同序返回。广播 / 提交归调用方，按序、中途失败即停。 */
  signTypedDataBatch(batch: readonly TypedDataPayload[]): Promise<readonly Hex[]>;
  /**
   * CCTP 入金：交意图，原生生成 EIP-3009 授权（不出原生）、组装 calldata、签整笔交易；本能力随即广播，返回 tx hash。
   * 广播失败（如 fee 涨了）原样抛出，不自动重签——重试即重新确认。
   */
  sendCctpDeposit(request: CctpDepositRequest): Promise<Hex>;
  /**
   * Sigla Bot 委托授权（SIGLA-1828，ADR-0188 §2.4 步骤 3）：一面原生确认签 attestation 附带的 `approveAgent`
   * [+ `approveBuilderFee`]。原生验签通过才亮 bot 专属文案，验不过 ⇒ `SigningPolicyRejectedError`（不降级成「外部设备」）。
   * 只签不发：提交归调用方。Web / 桌面的配对手机句柄恒拒（建立委托只在手机上签，ADR-0217 §5）。
   */
  signBotAgentApproval(batch: BotAgentApprovalBatch): Promise<BotAgentApprovalSignatures>;
}

export interface BotAgentApprovalBatch {
  readonly approval: TypedDataPayload;
  readonly attestation: BotAgentAttestation;
  /** master 的 builder fee 未批时同批追加（bot 授权不以「先开启交易」为前提）。 */
  readonly builderFee: TypedDataPayload | null;
}

export interface BotAgentApprovalSignatures {
  readonly approval: Hex;
  readonly builderFee: Hex | null;
}

// agent 的选取与供给都在 `agentSource.ts` 的 `AgentSource` port 后面（#110）——
// 原 `AgentProvisioner` 已并入其 `provisionAgent`。

/** refresh 所需的 5 个 /info 端点（结构性子集，InfoClient 天然满足；测试注 fake）。 */
export interface OnboardingInfoSource {
  userRole(args: { user: Address }): Promise<{ role: string }>;
  /** 非 null = 该地址是多签用户（普通地址为 null）。 */
  userToMultiSigSigners(args: { user: Address }): Promise<object | null>;
  approvedBuilders(args: { user: Address }): Promise<ReadonlyArray<string>>;
  maxBuilderFee(args: { user: Address; builder: Address }): Promise<number>;
  extraAgents(args: {
    user: Address;
    // SDK 0.33 起 validUntil 可为 null（无到期 agent）；映射处收敛为永不过期。
  }): Promise<ReadonlyArray<{ address: string; name: string; validUntil: number | null }>>;
}

/** master 签名的 user-signed action 子集（结构性子集，ExchangeClient 天然满足）。 */
export interface OnboardingExchange {
  approveAgent(args: { agentAddress: Address; agentName: string | null }): Promise<unknown>;
  approveBuilderFee(args: { maxFeeRate: string; builder: Address }): Promise<unknown>;
}

export type OnboardingExchangeFactory = (deps: {
  wallet: SigningWallet;
  nonceManager: () => number;
}) => OnboardingExchange;

/** 壳层输入适配器灌入的会话输入。 */
export interface AuthSessionInputs {
  /** 会话来源就绪（Web = 设备会话与 agent key 读完，mobile = 活跃账户读完）；未就绪 → Initializing。 */
  readonly providerReady: boolean;
  readonly authenticated: boolean;
  /**
   * 本机的 master 签名器（Web = 配对手机，mobile = 金库确认档 / DEV 本地私钥）；`null` = 本机没有 master 签名器。
   * 壳直接给定，AuthSession 不做选取——一台设备一次只登一个 master（ADR-0207 §1）。
   */
  readonly masterWallet: SessionWallet | null;
}
