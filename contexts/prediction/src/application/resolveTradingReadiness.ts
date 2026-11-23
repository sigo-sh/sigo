/**
 * resolveTradingReadiness — 门状态解析编排：active 账户 + 链上/relayer 事实 → 门 + 缺失步骤。
 *
 * 纯判别在 `application/tradingGate`；这里只负责**取事实**（不纯）后喂给它。
 *
 * 🔴 **新用户路径全程读身份、零签名**（ADR-0013）：未部署 ⟹ 必然缺授权（从一个不存在的钱包无从
 * 授权）⇒ 无须查授权、也无须 signer 就能算出 `[deploy, approve]`。**只有已部署的钱包**才需要进一步
 * 查授权缺口（`resolveApprovalsMissing`）。**它现在是零签名的公开链读**（ERC-20 allowance /
 * ERC-1155 isApprovedForAll）——原先以为非 SecureClient 不可，那只是 SDK 的限制、不是协议的（ADR-0067 Addendum 2）。
 * 故它是**注入的 port**，本层不认识 SDK。
 *
 * React-free（application 层铁律）。集成测经注入 fake port 可测，不打真链。
 */
import type { TradingGateKind } from "@sigla/account";
import type { Address } from "@sigla/shared-kernel";

import type { PredictionAccount } from "../domain/entities/PredictionAccount";
import { deriveSetupSteps, deriveTradingGate, type PredictionSetupStep } from "./tradingGate";

export interface ResolveTradingReadinessDeps {
  /**
   * active deposit wallet 是否已在 relayer registry 部署（relayer `/deployed?type=WALLET`）。
   * **免鉴权、读身份**——见 `fetchWalletDeployed`。
   */
  readonly fetchDeployed: (address: Address) => Promise<boolean>;
  /**
   * 已部署钱包是否还缺交易授权（链上 diff）。**需 SecureClient（一次 L1 签名）**——具体实现在票 03
   * 的 beta SDK 边界（`infrastructure/secure-client/`）。**只对已部署钱包调**（未部署路径不碰它，见文件头）。
   */
  readonly resolveApprovalsMissing: (active: PredictionAccount) => Promise<boolean>;
}

export interface TradingReadiness {
  readonly gate: TradingGateKind;
  /** 缺失的 setup 步骤（喂给 `runApprovalSequence`；`[]` = 已就绪）。 */
  readonly steps: readonly PredictionSetupStep[];
  /** 解析所依据的 active 账户（回传供壳显示；`null` = 无可 setup 目标）。 */
  readonly active: PredictionAccount | null;
}

/** 解析一个已解析出的 active 账户的交易就绪状态。 */
export async function resolveTradingReadiness(
  deps: ResolveTradingReadinessDeps,
  active: PredictionAccount | null,
): Promise<TradingReadiness> {
  if (active === null) {
    return { gate: "NotReady", steps: [], active: null };
  }

  const deployed = await deps.fetchDeployed(active.address);
  // 未部署 ⟹ 必然缺授权：无从一个不存在的钱包授权 ⇒ 不查、不动 signer（读身份路径）。
  const approvalsMissing = deployed ? await deps.resolveApprovalsMissing(active) : true;

  const facts = { active, deployed, approvalsMissing };
  return {
    gate: deriveTradingGate(facts),
    steps: deriveSetupSteps(facts),
    active,
  };
}
