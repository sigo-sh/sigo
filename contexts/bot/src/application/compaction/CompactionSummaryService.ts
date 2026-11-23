import type { LanguageModelV4 } from "@ai-sdk/provider";
import { generateText } from "ai";

import type { ModelErrorCode, ModelOrigin, ModelSlot } from "@sigla/agent-tooling";

import {
  SUMMARY_MAX_OUTPUT_TOKENS,
  type SummaryRequestMessage,
} from "../../domain/calculators/compaction/summaryPrompt";
import type { CompactionModelCall } from "../../domain/entities/compaction";
import type { CoreRepositories } from "../../infrastructure/sqlite/coreRepositories";
import type {
  PlatformAllowanceService,
  PlatformRejection,
} from "../allowance/PlatformAllowanceService";

// 压缩的模型路由与记账（ADR-0242 §3 / §7 / §8，SIGLA-2008）：摘要是独立请求——关 thinking、不带 tools、`max_tokens` 3000，只发
// 调用方序列化好的两条消息。模型按接入方式解析：托管走用途 `compaction` 的路由（扣总额度、照记平台花费，不计入 Routine 日内上限）；
// BYOK 走用户自己的 key，先调这家的摘要模型，不可用时退回对话槽，调用失败照常改凭证状态。压缩不算 Run：花费记在压缩记录上。
// 发不发、何时发、失败怎么退避、作废怎么降级都归调用方（压缩编排）。

/** 摘要按对话槽的凭证走（压缩的是聊天线程；没有摘要模型时退回的也是对话槽）。 */
export const COMPACTION_SLOT: ModelSlot = "chat";

/** 摘要模型的解析结论：可直接调用的模型（候选已包好用量回报与故障切换）+ 实际来源；或不发请求的拒绝。 */
export type CompactionModelResolution =
  | { readonly ok: true; readonly model: LanguageModelV4; readonly modelOrigin: ModelOrigin }
  | { readonly ok: false; readonly rejection: PlatformRejection };

/**
 * 摘要模型的来源（ADR-0327 规则二：模型路由、用量计量、故障切换与错误归一归 model-access，组合根用它的 `ModelAccessService` 实现本端口）。
 * 托管走用途 `compaction` 的路由（扣总额度），BYOK 先摘要模型、不可用退回对话槽（同一把 key，失效不退回）。
 */
export interface CompactionModels {
  /** 此刻会接下摘要的对话槽来源（ADR-0242 §14）。 */
  slotOrigin(): ModelOrigin;
  /**
   * 解析 `botId` 这次摘要的模型。每拿到一次回报（托管已扣账）调 `onCall`，记实际接下调用的候选；`onCall` 同步落花费账、回账行 id 不需要返回给端口。
   */
  resolve(
    ownerId: string,
    botId: string,
    onCall: (call: CompactionModelCall) => void,
  ): Promise<CompactionModelResolution>;
  /** 一次调用失败的归一错误码（中止 / 网络等认不出的按上游错误）。 */
  errorCodeOf(error: unknown): ModelErrorCode;
}

/** 一次拿到回报的摘要请求：落在花费账里的那一行。 */
export interface CompactionCallReceipt {
  /** `bot_compaction_calls.call_id`：压缩记录用它指向产出摘要的请求。 */
  readonly callId: string;
  readonly call: CompactionModelCall;
}

export type CompactionSummaryResult =
  /** 拿到了模型输出（校验 / 作废由调用方 `finalizeSummary` 判；花费已落账）。 */
  | {
      readonly ok: true;
      readonly text: string;
      readonly finishReason: string;
      readonly receipt: CompactionCallReceipt;
      /** 实际接下这次请求的槽来源（解析那一刻；托管恒 `preset`）。编排在请求前读过一次，两次不一致时按端点记（ADR-0242 §14）。 */
      readonly modelOrigin: ModelOrigin;
    }
  /** 没发请求：额度 ≤ 0、托管熔断、BYOK 没有可用凭证（ADR-0242 §7：这种情况也不搬家）。 */
  | { readonly ok: false; readonly reason: "rejected"; readonly rejection: PlatformRejection }
  /** 发了但失败（已按错误码改过 BYOK 凭证状态）。 */
  | { readonly ok: false; readonly reason: "model_error"; readonly code: ModelErrorCode };

/** 一次摘要请求结束的运营指标原料（不含任何内容）。 */
export interface CompactionCallOutcome {
  readonly status: "ok" | "rejected" | "model_error";
  /** 失败原因：拒绝原因或归一后的模型错误码；成功为 null。 */
  readonly reason: PlatformRejection["reason"] | ModelErrorCode | null;
  readonly call: CompactionModelCall | null;
  readonly durationMs: number;
}

export interface CompactionSummaryServiceDeps {
  readonly db: Pick<CoreRepositories, "compactions">;
  readonly models: () => CompactionModels;
  /** 提交闸（平台额度 / 熔断 / BYOK 凭证）：核心的平台额度服务。 */
  readonly gate: () => PlatformAllowanceService;
  readonly ownerId: () => string;
  /** 每次 `summarize` 结束（含拒绝）调一次；写失败由实现吞掉。 */
  readonly onFinished?: (outcome: CompactionCallOutcome) => void;
  readonly now?: () => number;
}

export class CompactionSummaryService {
  private readonly deps: CompactionSummaryServiceDeps;

  constructor(deps: CompactionSummaryServiceDeps) {
    this.deps = deps;
  }

  /**
   * 此刻会接下摘要的对话槽来源（ADR-0242 §14）：压缩编排据此决定隔离端点内容、压缩记录记哪种来源。不按花费账的 provider 反推。
   */
  slotOrigin(): ModelOrigin {
    return this.deps.models().slotOrigin();
  }

  /**
   * 给 `botId` 的线程发一次摘要请求。拿到回报的那一刻（与托管扣账同一段同步代码）落花费账，所以作废、降级、重试的请求也进
   * `/usage`；压缩记录由调用方用回执里的 `callId` 落（`db.compactions.insert`）。
   */
  async summarize(
    botId: string,
    request: readonly SummaryRequestMessage[],
    options: { readonly abortSignal?: AbortSignal } = {},
  ): Promise<CompactionSummaryResult> {
    const now = this.deps.now ?? Date.now;
    const startedAt = now();
    let receipt: CompactionCallReceipt | null = null;
    const finish = (result: CompactionSummaryResult) => {
      this.deps.onFinished?.({
        status: result.ok ? "ok" : result.reason,
        reason: failureReasonOf(result),
        call: receipt?.call ?? null,
        durationMs: Math.max(0, now() - startedAt),
      });
      return result;
    };

    // 提交闸同一判据：托管看额度与平台熔断，BYOK 看对话槽凭证的状态。被拒不发请求。
    const models = this.deps.models();
    const rejection = await this.deps.gate().rejection(COMPACTION_SLOT);
    if (rejection !== null) return finish({ ok: false, reason: "rejected", rejection });
    // 回报到达即落花费账（与托管扣账同一段同步代码），作废、降级、重试的请求也进 `/usage`。
    const resolution = await models.resolve(this.deps.ownerId(), botId, (call) => {
      receipt = { callId: this.deps.db.compactions.insertCall(botId, call), call };
    });
    if (!resolution.ok) {
      return finish({ ok: false, reason: "rejected", rejection: resolution.rejection });
    }
    const model = resolution.model;
    try {
      const result = await generateText({
        model,
        system: request
          .filter((message) => message.role === "system")
          .map((message) => message.content)
          .join("\n\n"),
        messages: request
          .filter((message) => message.role === "user")
          .map((message) => ({ role: "user" as const, content: message.content })),
        maxOutputTokens: SUMMARY_MAX_OUTPUT_TOKENS,
        // 关 thinking（ADR-0242 §3）：AI SDK 的通用档位，DeepSeek 映射成 `thinking: { type: "disabled" }`。
        reasoning: "none",
        // 重试与退避归压缩编排（后台每轮最多 2 次），这里一次就是一次。
        maxRetries: 0,
        ...(options.abortSignal === undefined ? {} : { abortSignal: options.abortSignal }),
      });
      const served: CompactionCallReceipt | null = receipt;
      if (served === null) throw new Error("summary call finished without usage");
      return finish({
        ok: true,
        text: result.text,
        finishReason: result.finishReason,
        receipt: served,
        modelOrigin: resolution.modelOrigin,
      });
    } catch (error) {
      return finish({ ok: false, reason: "model_error", code: models.errorCodeOf(error) });
    }
  }
}

function failureReasonOf(result: CompactionSummaryResult): CompactionCallOutcome["reason"] {
  if (result.ok) return null;
  return result.reason === "rejected" ? result.rejection.reason : result.code;
}
