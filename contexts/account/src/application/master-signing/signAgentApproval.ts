/**
 * 只签不发的 `approveAgent` 原语（SIGLA-1828，ADR-0188 §2.4 步骤 3）——Sigla Bot 委托授权的手机端：
 *
 * 1. 确认**前**一次构建整批：服务端请求钉死的 `agentAddress` / `agentName`、一个新的 master nonce，HL typed data 由 SDK 干跑截取
 *    （`captureUserSignedAction`，不自己拼）；master 的 builder fee 未批时同批追加 `approveBuilderFee`（下一个 nonce）——
 *    撤销（`skipBuilderFee`）除外。
 * 2. 交 `nativeConfirmation.signBotAgentApproval` 一面原生确认：金库验 attestation（签发地址 ∈ 编译期登记表）、逐字核对后才亮
 *    bot 专属文案；验不过 ⇒ `SigningPolicyRejectedError`，没有降级路径。
 * 3. 产出 HL `/exchange` 请求体 `{ action, nonce, signature }`，**不提交**：交回 bot 所有者 DO，由它本地 ecrecover 后提交、
 *    编排换 key。builder fee 由本机自己提交（回放 SDK 调用、只认确认过的 digest），交给调用方决定时机。
 *
 * 不走 Enable Trading（ADR-0188 §2.4）：`AuthSession` / 交易就绪 / `AgentSource` 不动，`sigla-mobile` 的选取不会被顶掉。
 * React-free。
 */
import type { Hex } from "viem";

import {
  createExchangeClient,
  createInfoClient,
  normalizeAddress,
  type Address,
  type NetworkConfig,
} from "@sigla/shared-kernel";
import type { BotAgentAttestation, TypedDataPayload } from "@sigla/wallet";

import type { OnboardingExchangeFactory, OnboardingInfoSource, SessionWallet } from "../authPorts";
import { captureUserSignedAction, presignedSigningWallet } from "./presignedUserAction";

/** 服务端（bot 所有者 DO）签发的授权：`approveAgent` 的目标与名字由它钉死，原样签入。 */
export interface AgentApprovalGrant {
  readonly agentAddress: Address;
  /** 含 ` valid_until <ms>` 后缀的完整 named agent 名。 */
  readonly agentName: string;
  readonly attestation: BotAgentAttestation;
  /**
   * 不追加 builder fee（撤销：顶替到丢弃地址，金库只许单签 `[revoke]`）。缺省 = 未批时同批追加（激活 / 续签）。
   */
  readonly skipBuilderFee?: boolean;
}

/** HL user-signed `approveAgent` 的 `/exchange` 请求体（与 bot 提交端点的入参同形）。 */
export interface SignedAgentApproval {
  readonly action: {
    readonly type: "approveAgent";
    readonly signatureChainId: Hex;
    readonly hyperliquidChain: "Mainnet" | "Testnet";
    readonly agentAddress: Address;
    readonly agentName: string;
    readonly nonce: number;
  };
  readonly nonce: number;
  readonly signature: { readonly r: Hex; readonly s: Hex; readonly v: 27 | 28 };
}

export interface SignAgentApprovalResult {
  readonly approval: SignedAgentApproval;
  /** 同批签了 builder fee ⇒ 本机提交它的入口（只提交确认过的那份）；已批过 ⇒ null。 */
  readonly submitBuilderFee: (() => Promise<void>) | null;
}

export interface SignAgentApprovalDeps {
  readonly network: NetworkConfig;
  /** builder fee 是否已批（`maxBuilderFee`）；缺省走 shared-kernel hl-acl。 */
  readonly info?: Pick<OnboardingInfoSource, "maxBuilderFee">;
  readonly exchangeFactory?: OnboardingExchangeFactory;
  readonly now?: () => number;
}

/** 65 B `r ‖ s ‖ v` → HL 签名对象（v 归一到 27 / 28）。 */
function splitSignature(signature: Hex): SignedAgentApproval["signature"] {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature))
    throw new Error("signAgentApproval: malformed signature");
  const v = Number.parseInt(signature.slice(130, 132), 16);
  return {
    r: `0x${signature.slice(2, 66)}`,
    s: `0x${signature.slice(66, 130)}`,
    v: (v < 27 ? v + 27 : v) as 27 | 28,
  };
}

/** SDK 截取的 typed data → `/exchange` 的 action（字段即被签的 message，外加 type 与签名链）。 */
function approveAgentAction(typedData: TypedDataPayload): SignedAgentApproval["action"] {
  const { message, domain } = typedData;
  const chainId = Number(domain.chainId);
  const hyperliquidChain = message["hyperliquidChain"];
  if (hyperliquidChain !== "Mainnet" && hyperliquidChain !== "Testnet")
    throw new Error("signAgentApproval: unexpected hyperliquidChain");
  return {
    type: "approveAgent",
    signatureChainId: `0x${chainId.toString(16)}`,
    hyperliquidChain,
    agentAddress: normalizeAddress(String(message["agentAddress"]) as Address),
    agentName: String(message["agentName"]),
    nonce: Number(message["nonce"]),
  };
}

/**
 * 签 Sigla Bot 委托授权（见文件头）。`master` 必须带原生确认面（本机金库 master）；没有 ⇒ 抛错，不退回逐签。
 * 用户取消 ⇒ viem `UserRejectedRequestError`；attestation / 内容过不了金库策略 ⇒ `SigningPolicyRejectedError`。
 */
export async function signAgentApproval(
  deps: SignAgentApprovalDeps,
  master: SessionWallet,
  grant: AgentApprovalGrant,
): Promise<SignAgentApprovalResult> {
  const native = master.nativeConfirmation;
  if (native === undefined) throw new Error("signAgentApproval: master has no native confirmation");
  const { network } = deps;
  const exchangeFactory: OnboardingExchangeFactory =
    deps.exchangeFactory ?? ((d) => createExchangeClient(network, d));
  const info = deps.info ?? createInfoClient(network);
  const now = deps.now ?? Date.now;
  const builder = network.getBuilderAddress();

  const needsBuilderFee =
    grant.skipBuilderFee !== true &&
    (await info.maxBuilderFee({ user: master.address, builder })) <
      network.getBuilderFeeTenthsOfBp();
  const approvalNonce = now();
  const builderFeeNonce = approvalNonce + 1;
  const maxFeeRate = network.getBuilderMaxFeeRate();

  const approval = await captureUserSignedAction(master.address, network, (wallet) =>
    exchangeFactory({ wallet, nonceManager: () => approvalNonce }).approveAgent({
      agentAddress: grant.agentAddress,
      agentName: grant.agentName,
    }),
  );
  const builderFee = needsBuilderFee
    ? await captureUserSignedAction(master.address, network, (wallet) =>
        exchangeFactory({ wallet, nonceManager: () => builderFeeNonce }).approveBuilderFee({
          maxFeeRate,
          builder,
        }),
      )
    : null;

  const signatures = await native.signBotAgentApproval({
    approval,
    attestation: grant.attestation,
    builderFee,
  });

  const action = approveAgentAction(approval);
  const builderFeeSignature = signatures.builderFee;
  return {
    approval: { action, nonce: action.nonce, signature: splitSignature(signatures.approval) },
    submitBuilderFee:
      builderFee === null || builderFeeSignature === null
        ? null
        : async () => {
            await exchangeFactory({
              wallet: presignedSigningWallet(
                master.address,
                network,
                builderFee,
                builderFeeSignature,
              ),
              nonceManager: () => builderFeeNonce,
            }).approveBuilderFee({ maxFeeRate, builder });
          },
  };
}
