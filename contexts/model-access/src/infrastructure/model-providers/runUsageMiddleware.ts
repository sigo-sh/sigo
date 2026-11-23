import type {
  LanguageModelV4,
  LanguageModelV4Middleware,
  LanguageModelV4StreamPart,
  LanguageModelV4Usage,
  SharedV4ProviderMetadata,
} from "@ai-sdk/provider";
import { wrapLanguageModel } from "ai";

import type { ModelErrorCode, ModelProvider } from "@sigla/agent-tooling";
import { safeBN } from "@sigla/shared-kernel/server";

import { estimateModelCostUsd } from "../../domain/calculators/usage/estimateModelCost";
import { hostedPricing } from "../../domain/value-objects/model/hostedPricing";
import {
  catalogPricing,
  isSubscriptionProvider,
} from "../../domain/value-objects/model/modelCatalog";
import { ModelCallError } from "./modelCallError";
import { idleTimeoutLanguageModel } from "./streamIdleTimeout";

// Run 的用量中间件（SIGLA-1615「wrapLanguageModel middleware 抓 finish.usage」/ SIGLA-1656）：
// - 每次模型调用结束时把 `finish.usage` 换成 `RunUsageDelta` 交给调用方累加到 Run 上；花费优先取
//   OpenRouter 响应自带的 cost（usage accounting），否则按白名单静态价格表估算，都没有就记 null；
// - 模型调用的错误（建流失败与流中途的 error part）一律归一成 `ModelCallError`：harness 把错误 message
//   当失败原因落库并推给客户端，原始 provider 错误不能走那条路。

/**
 * 一次模型调用的用量增量，交给调用方累加到 Run 上（核心 `RunRepository.addUsage` 的入参形状相同——model-access 不依赖核心，各自声明、
 * 组合根结构化赋值）。
 */
export interface RunUsageDelta {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedTokens: number;
  /** 十进制字符串；null = 这次模型调用估不出价（不改累计值）。 */
  readonly costEstimateUsd: string | null;
  /** 十进制字符串；本次调用计入订阅套餐的额度（美元，ADR-0287 §8）。null = 不是套餐 / 响应没给（不改累计值）。 */
  readonly planAllowanceUsd: string | null;
}

/**
 * 一次模型调用的计价来源：由模型解析产出（`ModelAccessService.resolve` 的 `AccessCandidate` 即满足它），调用方整个交进来、不自己拼——
 * 托管标志漏传会让托管调用按目录价估（Go 无价 ⇒ 不扣额度）并记上「占套餐额度」。
 */
export interface MeteredModelSource {
  readonly provider: ModelProvider;
  readonly modelId: string;
  /** 托管调用（ADR-0312 §3）：估价先查托管影子价（`hostedPricing`），不记占套餐额度。BYOK 为 false，只按目录静态价。 */
  readonly hosted: boolean;
  /** 首个内容帧期限（`idleTimeoutLanguageModel` 的 `firstContentMs`）；null = 只按流空闲阈值。 */
  readonly firstContentTimeoutMs: number | null;
}

export interface RunUsageMiddlewareOptions {
  readonly source: MeteredModelSource;
  readonly onUsage: (delta: RunUsageDelta) => void;
  /** 归一一次调用错误（调用方顺带按错误码改凭证状态）。 */
  readonly classifyError: (error: unknown) => ModelErrorCode;
}

export function runUsageMiddleware(options: RunUsageMiddlewareOptions): LanguageModelV4Middleware {
  const normalize = (error: unknown): ModelCallError =>
    error instanceof ModelCallError
      ? error
      : new ModelCallError(options.classifyError(error), { cause: error });
  const { source } = options;
  const record = (usage: LanguageModelV4Usage, metadata: SharedV4ProviderMetadata | undefined) =>
    options.onUsage(usageDelta(source.provider, source.modelId, usage, metadata, source.hosted));

  return {
    specificationVersion: "v4",
    async wrapGenerate({ doGenerate }) {
      try {
        const result = await doGenerate();
        record(result.usage, result.providerMetadata);
        return result;
      } catch (error) {
        throw normalize(error);
      }
    },
    async wrapStream({ doStream }) {
      let result;
      try {
        result = await doStream();
      } catch (error) {
        throw normalize(error);
      }
      const stream = result.stream.pipeThrough(
        new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
          transform(part, controller) {
            if (part.type === "finish") record(part.usage, part.providerMetadata);
            controller.enqueue(
              part.type === "error" ? { ...part, error: normalize(part.error) } : part,
            );
          },
        }),
      );
      return { ...result, stream };
    },
  };
}

/** AI SDK 的 usage（输入含缓存命中）→ Run 累加量。`hosted` = 托管调用，估价先查影子价。 */
export function usageDelta(
  provider: ModelProvider,
  modelId: string,
  usage: LanguageModelV4Usage,
  metadata: SharedV4ProviderMetadata | undefined,
  hosted = false,
): RunUsageDelta {
  const cachedTokens = usage.inputTokens.cacheRead ?? 0;
  const inputTokens =
    usage.inputTokens.total ??
    (usage.inputTokens.noCache ?? 0) + cachedTokens + (usage.inputTokens.cacheWrite ?? 0);
  const outputTokens = usage.outputTokens.total ?? 0;
  // 自定义端点没有静态价，花费记不上（null），用量照记
  const pricing =
    provider === "custom"
      ? null
      : hosted
        ? hostedPricing(provider, modelId)
        : catalogPricing(provider, modelId);
  const reported = provider === "openrouter" ? openRouterCost(metadata) : null;
  return {
    inputTokens,
    outputTokens,
    cachedTokens,
    costEstimateUsd:
      reported ??
      (pricing === null
        ? null
        : estimateModelCostUsd(pricing, { inputTokens, cachedTokens, outputTokens })),
    // 占套餐额度只属于用户自己的订阅（ADR-0287 §8）；托管走平台的 Go 订阅，不记，免得 Run 详情给免费档显示「占套餐额度」（ADR-0239 §3）
    planAllowanceUsd:
      !hosted && isSubscriptionProvider(provider) ? opencodeAllowance(usage.raw) : null,
  };
}

/**
 * OpenCode Go：本次调用计入订阅额度的美元数，在逐步 `usage.raw.opencode.allowance`（AI SDK 的 `providerMetadata` 为空，多步 `totalUsage` 不带 raw，
 * 所以必须每步取，ADR-0287 §8）。缺失 / 非有限非负数 → null。
 */
function opencodeAllowance(raw: unknown): string | null {
  if (typeof raw !== "object" || raw === null) return null;
  const opencode = (raw as Record<string, unknown>)["opencode"];
  if (typeof opencode !== "object" || opencode === null) return null;
  const allowance = (opencode as Record<string, unknown>)["allowance"];
  if (typeof allowance !== "number" || !Number.isFinite(allowance) || allowance < 0) return null;
  return safeBN(allowance).toFixed();
}

/** OpenRouter usage accounting：`providerMetadata.openrouter.usage.cost`（credits，1 credit = 1 USD）。 */
function openRouterCost(metadata: SharedV4ProviderMetadata | undefined): string | null {
  const usage = metadata?.["openrouter"]?.["usage"];
  if (typeof usage !== "object" || usage === null || Array.isArray(usage)) return null;
  const cost = (usage as Record<string, unknown>)["cost"];
  if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) return null;
  return safeBN(cost).toFixed();
}

/**
 * 给一次模型调用包上用量中间件（harness 的 `beforeTurn` 每次现包）；内层先包流空闲超时（SIGLA-2086，带来源的首个内容帧期限），
 * 超时帧同样经中间件归一，托管多候选时每个候选各自计时。
 */
export function meteredLanguageModel(
  model: LanguageModelV4,
  options: RunUsageMiddlewareOptions,
): LanguageModelV4 {
  return wrapLanguageModel({
    model: idleTimeoutLanguageModel(model, {
      firstContentMs: options.source.firstContentTimeoutMs,
    }),
    middleware: runUsageMiddleware(options),
  });
}
