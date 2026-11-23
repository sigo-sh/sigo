import { createAnthropic } from "@ai-sdk/anthropic";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";

import type { PresetProvider, ProviderRegion } from "@sigla/agent-tooling";

import {
  modelReasoningEffort,
  providerCatalog,
} from "../../domain/value-objects/model/modelCatalog";

// 直连 provider、不经 AI Gateway。预设服务商的 Base URL 来自目录，`baseURLs` 是部署配置的后门（代理 / 替身），永不来自用户输入；
// 自定义端点的 Base URL 是用户填的、已过 `checkEndpointUrl`（SIGLA-1996）。

export type ProviderBaseUrls = Partial<Readonly<Record<PresetProvider, string>>>;

/** provider 出站的运行时配置：baseURL 覆盖 + fetch（测试注入替身）。 */
export interface ProviderTransport {
  readonly baseURLs?: ProviderBaseUrls;
  readonly fetch?: typeof fetch;
}

/** Bot 的版本号：与 apps/bot 的 package.json 同值，出站 `User-Agent` 用（ADR-0287 §4）。 */
const BOT_VERSION = "1.0.0";

/** 所有预设服务商的出站 `User-Agent`。AI SDK 会在 UA 后追加自己的后缀，出站 fetch 里整个覆盖掉。 */
export const BOT_USER_AGENT = `Sigla-Bot/${BOT_VERSION}`;

/**
 * 预设服务商的出站 fetch：统一覆盖 `User-Agent`；`sessionKey` 非 null（OpenCode Go）时再带 `x-opencode-session`（ADR-0287 §4）。
 * 值取 sha256 hex：不外发原始线程 id，同一线程的所有 Run 同值，利于 prompt cache。
 */
function presetFetch(transport: ProviderTransport, sessionKey: string | null): typeof fetch {
  const base = transport.fetch ?? fetch;
  let session: Promise<string> | null = null;
  return async (input, init) => {
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    headers.set("user-agent", BOT_USER_AGENT);
    if (sessionKey !== null) {
      session ??= sha256Hex(sessionKey);
      headers.set("x-opencode-session", await session);
    }
    return base(input, { ...init, headers });
  };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** 覆盖只认 provider：一家配了替身，它的所有区域都走替身。`region` 对不上目录时退回第一个地址。 */
export function providerBaseUrl(
  provider: PresetProvider,
  region: ProviderRegion | null,
  transport: ProviderTransport,
): string {
  const { endpoints } = providerCatalog(provider);
  const endpoint = endpoints.find((item) => item.region === region) ?? endpoints[0];
  return transport.baseURLs?.[provider] ?? endpoint.baseUrl;
}

/**
 * 现建一个 AI SDK `LanguageModel`。apiKey 只活在返回的实例里——调用方每次模型调用现建现丢
 *（Think `beforeTurn`），不缓存实例。
 *
 * OpenAI 走 Responses API：新模型在 Chat Completions 下只有 `reasoning_effort: none` 才能调 tool
 *（https://developers.openai.com/api/docs/models/gpt-6-luna）。
 */
/** 一次模型调用发往哪里：预设服务商 + 区域，或自定义端点的 Base URL。 */
export type ModelTarget =
  | { readonly provider: PresetProvider; readonly region: ProviderRegion | null }
  | { readonly provider: "custom"; readonly baseUrl: string };

/**
 * 自定义端点的出站一律不跟随重定向（ADR-0241 §4，SIGLA-1987 §4）：Workers 默认跟随，也会从 HTTPS 降到 HTTP，307 / 308 还会把对话内容重发到
 * 另一个地址。3xx 原样交给 AI SDK，按失败归一（`endpoint_redirected`）。
 */
export function noRedirectFetch(transport: ProviderTransport): typeof fetch {
  const base = transport.fetch ?? fetch;
  return (input, init) => base(input, { ...init, redirect: "manual" });
}

/** OpenRouter 请求恒带的路由偏好（ADR-0299 §5）。 */
export const OPENROUTER_NO_TRAINING_ROUTING = { zdr: true, data_collection: "deny" } as const;

export function createLanguageModel(
  input: ModelTarget & {
    readonly apiKey: string;
    readonly modelId: string;
    readonly transport: ProviderTransport;
    /**
     * 这次调用属于哪个线程（OpenCode Go 的 session 头按它哈希）。null = 没有线程（验活 / 摘要之外的一次性调用）：
     * 每个模型实例用一次性随机值。其余服务商不用。
     */
    readonly threadId?: string | null;
  },
): LanguageModelV4 {
  const { apiKey, modelId, transport } = input;
  if (input.provider === "custom") {
    // 只支持 OpenAI Chat Completions（ADR-0241 §4）。provider 记 `custom`，不按地址推断成预设服务商（闸只认来源，SIGLA-1988）。
    return createOpenAICompatible({
      name: "custom",
      apiKey,
      baseURL: input.baseUrl,
      fetch: noRedirectFetch(transport),
      includeUsage: true,
    })(modelId);
  }
  const { provider, region } = input;
  const settings = {
    apiKey,
    baseURL: providerBaseUrl(provider, region, transport),
    fetch: presetFetch(
      transport,
      provider === "opencode_go" ? `sigla-bot:${input.threadId ?? crypto.randomUUID()}` : null,
    ),
  };
  const { protocol } = providerCatalog(provider);
  switch (protocol) {
    case "anthropic-messages":
      return createAnthropic(settings)(modelId);
    case "openai-responses":
      return createOpenAI(settings).responses(modelId);
    case "deepseek":
      return createDeepSeek(settings)(modelId);
    case "openrouter":
      // usage accounting：响应带 cost（Run 花费以它为准，https://openrouter.ai/docs/use-cases/usage-accounting）。
      // 零留存与不训练（ADR-0299 §5）：每个请求都带，托管与 BYOK 一样，用户关不掉——OpenRouter 只路由到零留存、不收集数据的上游，
      // 这是 OpenRouter 记作「不训练的模型」的唯一依据（`isNoTrainingProvider`）。白名单模型都有 ZDR 上游（2026-11-15 查
      // `GET /api/v1/endpoints/zdr`）。
      return createOpenRouter(settings).chat(modelId, {
        usage: { include: true },
        provider: OPENROUTER_NO_TRAINING_ROUTING,
      });
    case "chat-completions": {
      // includeUsage：流式没有它就拿不到 usage，Run 的用量与花费都记不上。
      // 档位按模型声明（ADR-0287 §5），没声明的不传（各家各模型取值不通用）。
      const effort = modelReasoningEffort(provider, modelId);
      return createOpenAICompatible({
        ...settings,
        name: provider,
        includeUsage: true,
        ...(effort === null
          ? {}
          : {
              transformRequestBody: (body: Record<string, unknown>) => ({
                ...body,
                reasoning_effort: effort,
              }),
            }),
      })(modelId);
    }
  }
}

/** 一份凭证的模型调用目标。 */
export function modelTargetOf(
  credential:
    | { readonly provider: PresetProvider; readonly region: ProviderRegion | null }
    | { readonly provider: "custom"; readonly endpoint: { readonly baseUrl: string } },
): ModelTarget {
  return credential.provider === "custom"
    ? { provider: "custom", baseUrl: credential.endpoint.baseUrl }
    : { provider: credential.provider, region: credential.region };
}
