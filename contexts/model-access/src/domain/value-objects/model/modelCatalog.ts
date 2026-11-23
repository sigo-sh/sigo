import type { ModelProvider, PresetProvider, ProviderRegion } from "@sigla/agent-tooling";

// 预设服务商目录（ADR-0241 §3，SIGLA-1990）。协议和 Base URL 只给服务端选 adapter 和出站地址用，界面不展示。
//
// 模型白名单（SIGLA-1635 / SIGLA-1655）：下拉只列这里的模型，服务端保存时同样只收这里的 id；provider 另受
// `ENABLED_PROVIDERS` 开关（SIGLA-1666 起逐家实测后打开，SIGLA-1670；OpenAI、Anthropic 免实测开放）。
// 选型依据各 provider 官方模型页（2026-10-24 查）：每家至少一个「对话」档 + 一个便宜档（给巡检槽选），均标明支持
// tool use / function calling。OpenRouter 的 id 取自其 `GET /api/v1/models?supported_parameters=tools`。
// 改名单 = 改这一处（mobile 与 apps/bot 同读），旧 App 拿到服务端已下线的 id 会被 `MODEL_NOT_ALLOWED` 拒。
//
// 价格取各家官方定价页（2026-10-24 查）：Anthropic https://platform.claude.com/docs/en/about-claude/pricing 、
// OpenAI https://developers.openai.com/api/docs/pricing （standard、≤ 272K 上下文档）、DeepSeek
// https://api-docs.deepseek.com/quick_start/pricing （取高峰价，估算宁高勿低）；OpenRouter 条目取其标价
//（`GET https://openrouter.ai/api/v1/models` 的 `pricing`，2026-10-25 查，`deepseek/deepseek-v4.1-flash` 2026-11-05 重查，与上游原价可能不同），运行时优先用响应里的 cost。
// Haiku 5.5 取 ≤ 100K prompt 档。白名单每个模型都有静态价（SIGLA-1665，modelCatalog.test.ts 守）。
// Kimi https://platform.kimi.ai/docs/pricing/chat（USD 价，中国区按人民币计费，估算标「约」）、GLM
// https://docs.z.ai/guides/overview/pricing（2026-11-05 查）。
//
// 上下文窗口（token，SIGLA-1825 延迟加载阈值）：DeepSeek 取其定价页「CONTEXT LENGTH 1M」；其余取 OpenRouter
// `GET https://openrouter.ai/api/v1/models` 的 `context_length`（2026-10-31 查，Anthropic / OpenAI 直连同一模型同值）；
// Kimi、GLM 取其官方模型页（1,048,576 / 1M）。
//
// 零运行时依赖：本文件经 `.` 门进 mobile，不得 import zod 等运行时包。

/**
 * 静态价格表（USD / 百万 token，十进制字符串）：Run 的「约花费」按它换算（SIGLA-1625）；OpenRouter 响应自带
 * cost 时以响应为准。缓存写入按普通输入价计（各家写入溢价不同，估算标「约」）。
 */
export interface ModelPricing {
  readonly inputPerMTok: string;
  /** 缓存命中读取的单价。 */
  readonly cachedInputPerMTok: string;
  readonly outputPerMTok: string;
}

export interface CatalogModel {
  readonly id: string;
  /** 产品名（不翻译，provider 的品牌名）。 */
  readonly label: string;
  /** null = 没有可靠的公开价（只能靠 provider 响应里的 cost）。 */
  readonly pricing: ModelPricing | null;
  /** 上下文窗口（token）：tool 定义超过它的 10% 时延迟加载才生效（ADR-0221 §5）。 */
  readonly contextWindow: number;
  /**
   * 这个模型的推理档（`reasoning_effort`，ADR-0287 §5）：按模型而非按服务商声明，同一个模型在不同服务商上支持的档位不同。
   * 缺省 = 不传。
   */
  readonly reasoningEffort?: ReasoningEffort;
}

/** 目前只有 `low` 经实测验证（Kimi SIGLA-1990、GLM SIGLA-1670、Go 上的 glm-5.3 见 docs/spikes/bot-opencode-go/FINDINGS.md）。 */
export type ReasoningEffort = "low";

/** 计费方式（ADR-0287 §2）：`metered` = 按量付费；`subscription` = 订阅套餐（额度按窗口恢复，不按 token 付费）。 */
export type BillingKind = "metered" | "subscription";

/** 服务端选哪个 adapter。Kimi、GLM 走 Chat Completions（要回传 `reasoning_content`，SIGLA-1987）。 */
export type ProviderProtocol =
  "anthropic-messages" | "openai-responses" | "deepseek" | "openrouter" | "chat-completions";

/** 一个出站地址。`region` 为 null = 这家不分区。 */
export interface ProviderEndpoint {
  readonly region: ProviderRegion | null;
  readonly baseUrl: string;
}

/**
 * 这家实际能怎么限制花费（SIGLA-1987 §5）。`project_budget` 文档没写超限是否硬拦，文案不能写成硬上限；`none` = 文档查不到硬上限，
 * 提示只充小额。
 */
export type SpendLimitHint =
  "per_key" | "per_project_hard" | "per_workspace" | "project_budget" | "none";

/** `api` = 有余额接口；`console` = 只能到服务商查看。 */
export type BalanceCapability = "api" | "console";

export interface ProviderCatalog {
  readonly provider: PresetProvider;
  /** provider 品牌名（不翻译）。 */
  readonly label: string;
  readonly protocol: ProviderProtocol;
  readonly billing: BillingKind;
  /** 验活按这个顺序试，401 才试下一个（ADR-0241 §6）。分区的服务商国际区在前。 */
  readonly endpoints: readonly [ProviderEndpoint, ...ProviderEndpoint[]];
  /** 是否向用户显示识别出的区域。GLM 的 key 两区都通，记下的只是先通过的那个，不代表 key 的归属，所以不显示。 */
  readonly displaysRegion: boolean;
  readonly spendLimit: SpendLimitHint;
  readonly balance: BalanceCapability;
  /** 官网建 key 的页面；引导卡在这里提示「单独建一把带消费上限的 key」。 */
  readonly keyPageUrl: string;
  /**
   * 充值页（余额不足的「Top up」与「Check on …」落点，SIGLA-1995）。官方文档查得到的填充值 / 账单页，查不到的回退控制台首页
   * （出处见下方 `TOP_UP_SOURCES`）。分区服务商的中国区另给 {@link topUpUrlCn}。
   */
  readonly topUpUrl: string;
  /** 中国区充值页；缺省 = 与 `topUpUrl` 相同。 */
  readonly topUpUrlCn?: string;
  readonly models: readonly CatalogModel[];
  /** 引导卡对话槽的缺省选择（巡检槽缺省同对话槽，SIGLA-1635）。 */
  readonly defaultChatModel: string;
  /**
   * 线程压缩的摘要模型（ADR-0242 §8）：BYOK 用同一把 key 调它，不新增槽和 UI。null = 这家没配，摘要用对话槽的模型。
   * 摘要校准与验收只认 DeepSeek，其余 provider 的便宜档没真实跑过摘要，不配（对话槽一定能用）。
   */
  readonly summaryModelId: string | null;
  /**
   * 不训练的模型（ADR-0299 §5）：书面条款写明 API 输入默认不训练，且留存只限滥用监控、≤ 30 天，或零留存。不可训练内容（`dataUse:
   * "no_training"` connector 的内容）只进这样的模型。OpenRouter 恒为 true：Sigla 发出的每个请求都强制带
   * `provider: { zdr: true, data_collection: "deny" }`（`createLanguageModel`），托管与 BYOK 都一样、用户关不掉。DeepSeek 默认可用于训练，
   * Kimi 国际版同、GLM 中国区无明确条款，OpenCode Go 条款不可知。
   */
  readonly noTraining: boolean;
}

// 充值页出处（2026-11-06 查，均为官方文档）：
// Anthropic https://support.claude.com/en/articles/8977456-how-do-i-pay-for-my-api-usage （Billing 页 → Buy credits）；
// OpenAI https://help.openai.com/en/articles/8264644-billing-and-payments （「API billing overview」→ Buy credits）；
// OpenRouter https://openrouter.ai/docs/faq （「add credits on the Credits page」）；
// DeepSeek https://api-docs.deepseek.com/quick_start/error_codes/ （402 的「Top up page」）；
// Z.ai https://docs.z.ai/help/faq.md （「recharge from the billing page」）。
// 回退控制台首页：Kimi（文档只说「用户充值页面」没给链接；国际区 platform.kimi.ai、中国区 platform.kimi.com，
// platform.moonshot.cn 301 到后者）、GLM 中国区（文档只给了 finance/overview 等账单页，没有标明充值页）。
export const MODEL_CATALOG: readonly ProviderCatalog[] = [
  {
    provider: "anthropic",
    label: "Anthropic",
    protocol: "anthropic-messages",
    billing: "metered",
    endpoints: [{ region: null, baseUrl: "https://api.anthropic.com/v1" }],
    displaysRegion: false,
    spendLimit: "per_workspace",
    balance: "console",
    keyPageUrl: "https://platform.claude.com/settings/keys",
    topUpUrl: "https://platform.claude.com/settings/billing",
    models: [
      {
        id: "claude-sonnet-5-5",
        label: "Claude Sonnet 5.5",
        pricing: { inputPerMTok: "2", cachedInputPerMTok: "0.1", outputPerMTok: "10" },
        contextWindow: 1_000_000,
      },
      {
        id: "claude-haiku-5-5",
        label: "Claude Haiku 5.5",
        pricing: { inputPerMTok: "0.1", cachedInputPerMTok: "0.01", outputPerMTok: "0.5" },
        contextWindow: 1_000_000,
      },
      {
        id: "claude-opus-5-5",
        label: "Claude Opus 5.5",
        pricing: { inputPerMTok: "4", cachedInputPerMTok: "0.2", outputPerMTok: "20" },
        contextWindow: 1_000_000,
      },
    ],
    defaultChatModel: "claude-sonnet-5-5",
    summaryModelId: null,
    noTraining: true,
  },
  {
    provider: "openai",
    label: "OpenAI",
    protocol: "openai-responses",
    billing: "metered",
    endpoints: [{ region: null, baseUrl: "https://api.openai.com/v1" }],
    displaysRegion: false,
    spendLimit: "per_project_hard",
    balance: "console",
    keyPageUrl: "https://platform.openai.com/api-keys",
    topUpUrl: "https://platform.openai.com/account/billing",
    models: [
      {
        id: "gpt-6.1-sol",
        label: "GPT-6.1 Sol",
        pricing: { inputPerMTok: "2", cachedInputPerMTok: "0.1", outputPerMTok: "10" },
        contextWindow: 1_050_000,
      },
      {
        id: "gpt-6-luna",
        label: "GPT-6 Luna",
        pricing: { inputPerMTok: "0.1", cachedInputPerMTok: "0.01", outputPerMTok: "0.5" },
        contextWindow: 1_050_000,
      },
    ],
    defaultChatModel: "gpt-6.1-sol",
    summaryModelId: null,
    noTraining: true,
  },
  {
    provider: "openrouter",
    label: "OpenRouter",
    protocol: "openrouter",
    billing: "metered",
    endpoints: [{ region: null, baseUrl: "https://openrouter.ai/api/v1" }],
    displaysRegion: false,
    spendLimit: "per_key",
    balance: "api",
    keyPageUrl: "https://openrouter.ai/settings/keys",
    topUpUrl: "https://openrouter.ai/settings/credits",
    models: [
      {
        id: "anthropic/claude-sonnet-5.5",
        label: "Claude Sonnet 5.5",
        pricing: { inputPerMTok: "2", cachedInputPerMTok: "0.1", outputPerMTok: "10" },
        contextWindow: 1_000_000,
      },
      {
        id: "anthropic/claude-haiku-5.5",
        label: "Claude Haiku 5.5",
        pricing: { inputPerMTok: "0.1", cachedInputPerMTok: "0.01", outputPerMTok: "0.5" },
        contextWindow: 1_000_000,
      },
      {
        id: "openai/gpt-6.1-sol",
        label: "GPT-6.1 Sol",
        pricing: { inputPerMTok: "2", cachedInputPerMTok: "0.1", outputPerMTok: "10" },
        contextWindow: 1_050_000,
      },
      {
        id: "google/gemini-3.8-flash",
        label: "Gemini 3.8 Flash",
        pricing: { inputPerMTok: "0.825", cachedInputPerMTok: "0.0825", outputPerMTok: "4.125" },
        contextWindow: 1_048_576,
      },
      {
        id: "deepseek/deepseek-v4.1-flash",
        label: "DeepSeek V4.1 Flash",
        pricing: { inputPerMTok: "0.045", cachedInputPerMTok: "0.018", outputPerMTok: "0.5" },
        contextWindow: 1_048_576,
      },
    ],
    defaultChatModel: "anthropic/claude-sonnet-5.5",
    summaryModelId: null,
    noTraining: true,
  },
  {
    provider: "deepseek",
    label: "DeepSeek",
    protocol: "deepseek",
    billing: "metered",
    endpoints: [{ region: null, baseUrl: "https://api.deepseek.com" }],
    displaysRegion: false,
    spendLimit: "none",
    balance: "api",
    keyPageUrl: "https://platform.deepseek.com/api_keys",
    topUpUrl: "https://platform.deepseek.com/top_up",
    models: [
      {
        id: "deepseek-v4-pro",
        label: "DeepSeek V4 Pro",
        pricing: { inputPerMTok: "1.32", cachedInputPerMTok: "0.044", outputPerMTok: "3.96" },
        contextWindow: 1_000_000,
      },
      {
        id: "deepseek-flash",
        label: "DeepSeek Flash",
        pricing: { inputPerMTok: "0.3", cachedInputPerMTok: "0.006", outputPerMTok: "1.2" },
        contextWindow: 1_000_000,
      },
    ],
    defaultChatModel: "deepseek-v4-pro",
    summaryModelId: "deepseek-flash",
    noTraining: false,
  },
  {
    provider: "kimi",
    label: "Kimi",
    protocol: "chat-completions",
    billing: "metered",
    endpoints: [
      { region: "intl", baseUrl: "https://api.moonshot.ai/v1" },
      { region: "cn", baseUrl: "https://api.moonshot.cn/v1" },
    ],
    displaysRegion: true,
    spendLimit: "project_budget",
    balance: "api",
    keyPageUrl: "https://platform.kimi.ai/console/api-keys",
    topUpUrl: "https://platform.kimi.ai",
    topUpUrlCn: "https://platform.kimi.com",
    models: [
      {
        id: "kimi-k3.1-pro",
        label: "Kimi K3.1 Pro",
        pricing: { inputPerMTok: "2", cachedInputPerMTok: "0.2", outputPerMTok: "10" },
        contextWindow: 1_048_576,
        reasoningEffort: "low",
      },
    ],
    defaultChatModel: "kimi-k3.1-pro",
    summaryModelId: null,
    noTraining: false,
  },
  {
    provider: "glm",
    label: "GLM",
    protocol: "chat-completions",
    billing: "metered",
    endpoints: [
      { region: "intl", baseUrl: "https://api.z.ai/api/paas/v4" },
      { region: "cn", baseUrl: "https://open.bigmodel.cn/api/paas/v4" },
    ],
    displaysRegion: false,
    spendLimit: "none",
    balance: "console",
    keyPageUrl: "https://z.ai/manage-apikey/apikey-list",
    topUpUrl: "https://z.ai/manage-apikey/billing",
    topUpUrlCn: "https://open.bigmodel.cn",
    models: [
      {
        id: "glm-5.3",
        label: "GLM-5.3",
        pricing: { inputPerMTok: "1.4", cachedInputPerMTok: "0.26", outputPerMTok: "4.4" },
        contextWindow: 1_000_000,
        reasoningEffort: "low",
      },
      {
        id: "glm-5.3-flash",
        label: "GLM-5.3 Flash",
        pricing: { inputPerMTok: "0.15", cachedInputPerMTok: "0.03", outputPerMTok: "0.5" },
        contextWindow: 1_000_000,
        reasoningEffort: "low",
      },
    ],
    defaultChatModel: "glm-5.3",
    summaryModelId: null,
    noTraining: false,
  },
  {
    // 订阅套餐（ADR-0287）：key 是用户自己的 OpenCode Go 订阅，额度按窗口恢复。模型来自 `GET /inference/go/v1/models`，
    // 只收原生走 Chat Completions 且 tool 往返实测通过的四个（docs/spikes/bot-opencode-go/FINDINGS.md，2026-11-13）。
    // 套餐模型没有按 token 的静态价（pricing: null）：Run 显示「占套餐额度约 $x」，取自响应的 allowance。上下文窗口取其 `limit.context`。
    // Go 没有分区、没有余额接口（console 的 go/status 未公开，ADR-0287 §8）。
    provider: "opencode_go",
    label: "OpenCode Go",
    protocol: "chat-completions",
    billing: "subscription",
    endpoints: [{ region: null, baseUrl: "https://opencode.ai/inference/go/openai/v1" }],
    displaysRegion: false,
    spendLimit: "none",
    balance: "console",
    keyPageUrl: "https://opencode.ai/auth",
    topUpUrl: "https://opencode.ai/go",
    models: [
      {
        id: "glm-5.3",
        label: "GLM-5.3",
        pricing: null,
        contextWindow: 1_000_000,
        reasoningEffort: "low",
      },
      // kimi-k3 在 Go 上只支持 max（FINDINGS §4），不传档位
      { id: "kimi-k3", label: "Kimi K3", pricing: null, contextWindow: 1_000_000 },
      { id: "deepseek-v4-pro", label: "DeepSeek V4 Pro", pricing: null, contextWindow: 1_000_000 },
      {
        id: "deepseek-v4.1-flash",
        label: "DeepSeek V4.1 Flash",
        pricing: null,
        contextWindow: 1_000_000,
      },
    ],
    defaultChatModel: "deepseek-v4-pro",
    summaryModelId: "deepseek-v4.1-flash",
    noTraining: false,
  },
];

/**
 * 对用户开放的 provider（SIGLA-1666 裁决：没实测过的不开放）。SIGLA-1670 逐模型实测后打开 OpenRouter、Kimi；GLM 等控制台核对跨区计费后再开。
 * OpenAI、Anthropic 由大佬裁定免实测直接开放（2026-11-06，ADR-0241 修订），直连实测仍归 SIGLA-2001。OpenCode Go 2026-11-13 四个模型真调验活 + tool 往返全过后开放
 * （`opencodeGo.live.test.ts`，SIGLA-2337）。其余 provider 的 adapter / 名单 / 价格表保留。
 * 客户端只列 {@link OFFERED_MODEL_CATALOG}（按目录顺序，Anthropic、OpenAI 在最前），服务端保存 / 改槽时同样只收这里的 provider。
 */
export const ENABLED_PROVIDERS: readonly PresetProvider[] = [
  "anthropic",
  "openai",
  "openrouter",
  "deepseek",
  "kimi",
  "opencode_go",
];

export function isProviderEnabled(provider: PresetProvider): boolean {
  return ENABLED_PROVIDERS.includes(provider);
}

/** 客户端可选的名单：`MODEL_CATALOG` 里已开放的 provider。 */
export const OFFERED_MODEL_CATALOG: readonly ProviderCatalog[] = MODEL_CATALOG.filter((entry) =>
  isProviderEnabled(entry.provider),
);

/** 是不是预设服务商（不是自定义端点）。 */
export function isPresetProvider(provider: ModelProvider): provider is PresetProvider {
  return provider !== "custom";
}

/**
 * 文案点名用的服务商名：预设取品牌名，自定义端点取用户起的名字（缺省是域名，服务端恒有值；读不到时退回通用称呼，不翻译，和品牌名同处一个插值位）。
 */
export function providerDisplayName(provider: ModelProvider, endpointName: string | null): string {
  return provider === "custom"
    ? (endpointName ?? "Custom endpoint")
    : providerCatalog(provider).label;
}

export function providerCatalog(provider: PresetProvider): ProviderCatalog {
  const entry = MODEL_CATALOG.find((item) => item.provider === provider);
  // MODEL_CATALOG 覆盖 PresetProvider 全集（modelCatalog.test.ts 守）
  if (entry === undefined) throw new Error(`no catalog for provider ${provider}`);
  return entry;
}

// 只取域名，用正则而不是 `new URL`：本文件进 mobile，RN 的 URL 没有实现 `hostname`。
function hostOf(url: string): string {
  return /^https?:\/\/([^/]+)/.exec(url)?.[1] ?? url;
}

/** 这家 key 会发往的域名（界面如实告知），按目录顺序。 */
export function providerHosts(provider: PresetProvider): string[] {
  return providerCatalog(provider).endpoints.map((endpoint) => hostOf(endpoint.baseUrl));
}

/** 取 key 页的域名（「Get an API key on …」「Check on …」）。 */
export function providerKeyHost(provider: PresetProvider): string {
  return hostOf(providerCatalog(provider).keyPageUrl);
}

/** 这家的模型是不是不训练的模型（ADR-0299 §5）；自定义端点条款不可知，恒 false。 */
export function isNoTrainingProvider(provider: ModelProvider): boolean {
  return isPresetProvider(provider) && providerCatalog(provider).noTraining;
}

/** 充值页：分区服务商按凭证存的区域取；`region` 为 null / 不分区 → 缺省（国际区）地址。 */
export function providerTopUpUrl(provider: PresetProvider, region: ProviderRegion | null): string {
  const entry = providerCatalog(provider);
  return region === "cn" ? (entry.topUpUrlCn ?? entry.topUpUrl) : entry.topUpUrl;
}

/** 充值页的域名（「Check on …」）。 */
export function providerTopUpHost(provider: PresetProvider, region: ProviderRegion | null): string {
  return hostOf(providerTopUpUrl(provider, region));
}

/** 白名单内某模型的静态价；不在白名单或无公开价 → null。 */
export function catalogPricing(provider: PresetProvider, modelId: string): ModelPricing | null {
  return providerCatalog(provider).models.find((model) => model.id === modelId)?.pricing ?? null;
}

/** 白名单内某模型的上下文窗口（token）；不在白名单 → null（调用方按「窗口未知」从严处理）。 */
export function modelContextWindow(provider: PresetProvider, modelId: string): number | null {
  return (
    providerCatalog(provider).models.find((model) => model.id === modelId)?.contextWindow ?? null
  );
}

/** 白名单内某模型的推理档；没声明 / 不在白名单 → null（不传 `reasoning_effort`）。 */
export function modelReasoningEffort(
  provider: PresetProvider,
  modelId: string,
): ReasoningEffort | null {
  return (
    providerCatalog(provider).models.find((model) => model.id === modelId)?.reasoningEffort ?? null
  );
}

/** 这家是订阅套餐吗（ADR-0287）。接受任意字符串：Run 行的 `provider` 列是 string；自定义端点与目录外的恒为 false。 */
export function isSubscriptionProvider(provider: string): boolean {
  return MODEL_CATALOG.some(
    (entry) => entry.provider === provider && entry.billing === "subscription",
  );
}

/** 这家的摘要模型；没配 / 自定义端点 → null（用对话槽的模型）。 */
export function summaryModelIdOf(provider: ModelProvider): string | null {
  return isPresetProvider(provider) ? providerCatalog(provider).summaryModelId : null;
}

export function isCatalogModel(provider: PresetProvider, modelId: string): boolean {
  return providerCatalog(provider).models.some((model) => model.id === modelId);
}
