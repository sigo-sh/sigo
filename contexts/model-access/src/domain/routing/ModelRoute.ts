import {
  modelOriginOfProvider,
  type CredentialStatus,
  type ModelAccessMode,
  type ModelOrigin,
  type ModelProvider,
  type RunSource,
} from "@sigla/agent-tooling";

import {
  credentialRejectReason,
  type ModelRejectReason,
} from "../value-objects/model/accessRejection";
import {
  hostedRouteKey,
  type HostedCandidate,
  type HostedPurpose,
  type HostedRoutes,
  type HostedTier,
} from "../value-objects/model/hostedRouting";
import { isNoTrainingProvider, summaryModelIdOf } from "../value-objects/model/modelCatalog";

// 模型路由（ADR-0327 §6）：按用途、托管 / BYOK、不可训练内容约束、额度与熔断状态，决定这一次模型调用能不能发、发给谁。纯函数：
// 入参是调用方已读好的事实（额度桶 / 熔断标记 / 凭证 / 路由表），不读存储、不 await；`ThinkAgentRuntime` 与压缩只经
// `ModelAccessService` 调它，不再自己拼 hosted / no-training 的判据。规则出处：ADR-0239 §1 §2 §4 §8、ADR-0241 §2 §5、ADR-0242 §8 §14、
// ADR-0299 §5、ADR-0312 §4。

/** Run 来源 → 托管用途路由：Routine 来源走便宜档 `routine`，其余（用户发起）走 `chat`（ADR-0239 §2 / §5）。 */
export function hostedPurposeOf(source: RunSource): HostedPurpose {
  return source === "routine" ? "routine" : "chat";
}

/** BYOK 下某个模型槽引用的凭证的最小事实；槽空着 = null。 */
export interface RouteCredential {
  readonly provider: ModelProvider;
  readonly status: CredentialStatus;
}

/**
 * 这一槽此刻的模型来源（ADR-0242 §14）：托管恒 `preset`；BYOK 按槽里凭证的 provider，自定义端点为 `custom`。槽空着（解析会被拒）也记
 * `custom`（fail-closed）。
 */
export function routeOrigin(
  mode: ModelAccessMode,
  credential: Pick<RouteCredential, "provider"> | null,
): ModelOrigin {
  if (mode === "hosted") return "preset";
  return credential === null ? "custom" : modelOriginOfProvider(credential.provider);
}

/**
 * 这一槽此刻用的是不是不训练的模型（ADR-0299 §5）：托管 = 这个 bot 要不可训练内容时恒走 `no_training` 路由（候选只收不训练的模型），
 * 否则走 DeepSeek 直连；BYOK 按槽里凭证的 provider（自定义端点、槽空着都算否，fail-closed）。
 */
export function routeNoTraining(
  mode: ModelAccessMode,
  credential: Pick<RouteCredential, "provider"> | null,
  botNeedsNoTraining: boolean,
): boolean {
  if (mode === "hosted") return botNeedsNoTraining;
  return credential !== null && isNoTrainingProvider(credential.provider);
}

/** 准入闸的入参：调用方读好的所有者级事实。 */
export type ModelAdmissionInput =
  | { readonly mode: "byok"; readonly credential: RouteCredential | null }
  | {
      readonly mode: "hosted";
      /** 可用额度 ≤ 0。 */
      readonly allowanceExhausted: boolean;
      /** 下一个 UTC 0 点（ISO）：`allowance_exhausted` 拒绝带它。 */
      readonly resetsAt: string;
      /** 托管熔断（ADR-0239 §8）：只挡新的提交（`submit`），已在跑的 Run 跑完（`call` 不看）。 */
      readonly circuit: "paused" | "ok";
      /** 这次调用是 Routine 用途且当日 Routine 花费已到上限；非 Routine 用途传 false。 */
      readonly routineCapReached: boolean;
    };

export interface ModelAdmissionRejection {
  readonly reason: ModelRejectReason;
  readonly resetsAt: string | null;
}

/**
 * 准入闸：null = 放行。`submit` = 聊天提交 / 派活前（含平台熔断）；`call` = 每次模型调用前（不看熔断，花费上限 = 单个 Run，硬上限是 provider 预付余额）。
 * BYOK 只看凭证（失效的凭证也拦），不受额度与熔断影响（ADR-0239 §1）。
 */
export function modelAdmission(
  input: ModelAdmissionInput,
  phase: "submit" | "call",
): ModelAdmissionRejection | null {
  if (input.mode === "byok") {
    const reason = credentialRejectReason(input.credential);
    return reason === null ? null : { reason, resetsAt: null };
  }
  if (input.allowanceExhausted || input.routineCapReached) {
    return { reason: "allowance_exhausted", resetsAt: input.resetsAt };
  }
  if (phase === "submit" && input.circuit === "paused") {
    return { reason: "hosted_unavailable", resetsAt: null };
  }
  return null;
}

/** 托管路由的入参：档位 × 用途 × 不可训练内容约束选出一格有序候选。 */
export interface HostedRouteInput {
  readonly purpose: HostedPurpose;
  /** 这个 bot 要不可训练内容（ADR-0299 §5）：`chat` / `routine` 改走 `no_training` 格。 */
  readonly noTraining: boolean;
  readonly tier: HostedTier;
  readonly routes: HostedRoutes;
}

/** 托管：这次调用的有序候选（首选在前，首选不可用时同一次调用换下一个，ADR-0312 §4）。 */
export function hostedCandidates(input: HostedRouteInput): readonly HostedCandidate[] {
  return input.routes[input.tier][hostedRouteKey(input.purpose, input.noTraining)];
}

/**
 * BYOK 压缩（ADR-0242 §8）：同一把 key 先调这家的摘要模型，不可用时退回槽里的模型；这家没配摘要模型（含自定义端点）或与槽里相同 → null
 *（直接用槽里的）。其余用途不换模型（用户自己选的）。
 */
export function byokSummaryModelId(
  purpose: HostedPurpose,
  credential: Pick<RouteCredential, "provider">,
  slotModelId: string,
): string | null {
  if (purpose !== "compaction") return null;
  const summary = summaryModelIdOf(credential.provider);
  return summary === null || summary === slotModelId ? null : summary;
}
