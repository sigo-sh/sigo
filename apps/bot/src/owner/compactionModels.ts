import { modelOriginOfProvider, type ModelErrorCode } from "@sigla/agent-tooling";
import {
  COMPACTION_SLOT,
  type CompactionModelCall,
  type CompactionModels,
} from "@sigla/bot/server";
import {
  failoverLanguageModel,
  meteredLanguageModel,
  ModelCallError,
  type AccessModel,
  type ModelAccessService,
} from "@sigla/model-access/server";

// 压缩摘要的模型来源（核心 `CompactionModels` 端口的实现，ADR-0327 规则四）：解析走 model-access 的 `ModelAccessService`（用途 `compaction`），
// 有序候选各包用量中间件再串成故障切换；回报到达即扣账（托管）并交给核心落花费账，记实际接下调用的候选。

export function compactionModelsOf(access: () => ModelAccessService): CompactionModels {
  return {
    slotOrigin: () => access().slotOrigin(COMPACTION_SLOT),
    async resolve(ownerId, botId, onCall) {
      const resolution = await access().resolve(ownerId, COMPACTION_SLOT, "compaction", botId);
      if (!resolution.ok) return { ok: false, rejection: resolution.rejection };
      const resolved = resolution.model;
      return {
        ok: true,
        model: meteredModel(resolved, onCall),
        modelOrigin:
          resolved.mode === "hosted" ? "preset" : modelOriginOfProvider(resolved.provider),
      };
    },
    errorCodeOf: modelErrorCodeOf,
  };
}

/** BYOK 的切换是摘要模型退回对话槽，日志事件与托管故障切换分开。 */
function meteredModel(
  resolved: AccessModel,
  onCall: (call: CompactionModelCall) => void,
): ReturnType<typeof failoverLanguageModel> {
  return failoverLanguageModel(
    resolved.candidates.map((candidate) => ({
      model: meteredLanguageModel(candidate.languageModel, {
        source: candidate,
        onUsage: (delta) => {
          candidate.charge(delta.costEstimateUsd);
          onCall({
            modelAccess: resolved.mode,
            provider: candidate.provider,
            modelId: candidate.modelId,
            ...delta,
          });
        },
        classifyError: (error) => candidate.recordError(error),
      }),
      onServe: () => undefined,
    })),
    resolved.mode === "hosted"
      ? { logEvent: "hosted_model_failover" }
      : // BYOK 的摘要模型与槽内模型共用同一把 key：key 失效 / 额度用完不退回（再打一次照样失败）
        { logEvent: "summary_model_fallback", sameCredential: true },
  );
}

/** AI SDK 可能把中间件抛的 `ModelCallError` 包一层；找不到归一结果的（中止 / 网络）按上游错误。 */
function modelErrorCodeOf(error: unknown): ModelErrorCode {
  for (let current: unknown = error, depth = 0; current != null && depth < 5; depth += 1) {
    if (current instanceof ModelCallError) return current.code;
    current =
      (current as { cause?: unknown; lastError?: unknown }).lastError ??
      (current as { cause?: unknown }).cause;
  }
  return "upstream_error";
}
