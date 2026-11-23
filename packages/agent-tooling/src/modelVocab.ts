import { z } from "zod";

// 模型接入的封闭词表（ADR-0327 §1：model-access 与核心共用的最小形状，下沉到叶子包，避免核心 ↔ model-access 互引）。
// DDL 的 CHECK 与这里逐一对应——库里封闭、代码里也封闭，改一边必须改另一边（SIGLA-1648 §0「枚举」）。零运行时依赖（仅 zod）。

/** 预设服务商（ADR-0241 §3）：Sigla 内置 Base URL、协议与模型白名单。 */
export const PRESET_PROVIDERS = [
  "anthropic",
  "openai",
  "deepseek",
  "openrouter",
  "kimi",
  "glm",
  "opencode_go",
] as const;
/** 凭证的服务商：预设服务商 + 自定义端点 `custom`（SIGLA-1996，地址与模型由用户填，可有多份）。 */
export const MODEL_PROVIDERS = [...PRESET_PROVIDERS, "custom"] as const;
/** 预设服务商的区域：key 按区域分开的服务商才有（Kimi、GLM）；其余服务商不分区，记 null。 */
export const PROVIDER_REGIONS = ["intl", "cn"] as const;
/**
 * Run 的模型来源（ADR-0241 §5）：`preset` = Sigla 实测过的托管候选或预设服务商；`custom` = 未经实测、完全控制模型输出的自定义端点，
 * 交易写一律人审。
 */
export const MODEL_ORIGINS = ["preset", "custom"] as const;
export const CREDENTIAL_STATUSES = ["ok", "invalid_key", "out_of_credit"] as const;
/** 模型接入（ADR-0239 §1）：托管模型（新所有者缺省，扣平台额度）/ 自带 key（模型凭证，不扣额度）。 */
export const MODEL_ACCESS_MODES = ["hosted", "byok"] as const;
/** 模型槽：对话槽（必填）/ 巡检槽（选填，缺省同对话槽）。 */
export const MODEL_SLOTS = ["chat", "check"] as const;

export const ModelProviderSchema = z.enum(MODEL_PROVIDERS);
export type ModelProvider = z.infer<typeof ModelProviderSchema>;

export const PresetProviderSchema = z.enum(PRESET_PROVIDERS);
export type PresetProvider = z.infer<typeof PresetProviderSchema>;

export const ProviderRegionSchema = z.enum(PROVIDER_REGIONS);
export type ProviderRegion = z.infer<typeof ProviderRegionSchema>;

export const ModelOriginSchema = z.enum(MODEL_ORIGINS);
export type ModelOrigin = z.infer<typeof ModelOriginSchema>;

/** 凭证状态；`rate_limited` 是 Run 的失败原因，不在此列。 */
export const CredentialStatusSchema = z.enum(CREDENTIAL_STATUSES);
export type CredentialStatus = z.infer<typeof CredentialStatusSchema>;

export const ModelSlotSchema = z.enum(MODEL_SLOTS);
export type ModelSlot = z.infer<typeof ModelSlotSchema>;

export const ModelAccessModeSchema = z.enum(MODEL_ACCESS_MODES);
export type ModelAccessMode = z.infer<typeof ModelAccessModeSchema>;

/**
 * 一次模型调用失败的归一结果（SIGLA-1635 / SIGLA-1655）。各家 provider 的 HTTP status 语义不一致
 *（OpenAI 余额耗尽是 429、Anthropic 自设消费上限是 400），不能只看 status，归一在 model-access 的
 * `classifyProviderError` 里按 provider 做。
 *
 * - `invalid_key` / `out_of_credit`：改[[凭证状态]]，用到这份凭证的[[模型槽]]暂停直到修好；
 * - `rate_limited`：退避重试，仍败记 Run 失败，不改凭证状态；
 * - `plan_limit_reached`：订阅套餐的额度用完（ADR-0287 §6）。只让这一次 Run 失败并通知；不改凭证状态、不暂停槽、不回落托管、不退避重试
 *   （额度按窗口自动恢复，等不到窗口重置重试也没用）；
 * - `model_unavailable`：所选模型这把 key 用不了（下线 / 无权限 / 不支持 tool），保存时拒；
 * - `upstream_error`：provider 过载 / 5xx / 网络 / 超时；
 * - `coding_plan_key`：这是编程套餐的 key，只能换按量付费的（ADR-0241 §7），保存时拒；
 * - `ip_restricted`：key 所属组织开了 IP 白名单，Worker 出口 IP 不固定，请求进不去；key 本身没坏，不改凭证状态。
 * - `context_overflow`：输入超过模型上下文窗口（ADR-0242 §6，SIGLA-2006）。不故障切换、当次不重试，Run 记 `model_error`（用户只看
 *   通用模型错误文案），另记标记让下一次 Run 首调前强制同步压缩；不改凭证状态。
 * - 自定义端点专有（SIGLA-1996，ADR-0241 §4）：`tool_unsupported` 验活时模型没调 tool；`endpoint_blocked` 平台拒绝连这个地址（响应体
 *   `error code: 1003` IP 字面量 / `1016` 解析不了或解析到内网，两者分不开，文案写「无法解析或地址不允许」）；`endpoint_redirected` 端点回了
 *   3xx（出站不跟随重定向）。都不改凭证状态。
 */
export const MODEL_ERROR_CODES = [
  "invalid_key",
  "out_of_credit",
  "rate_limited",
  "plan_limit_reached",
  "model_unavailable",
  "upstream_error",
  "coding_plan_key",
  "ip_restricted",
  "tool_unsupported",
  "endpoint_blocked",
  "endpoint_redirected",
  "context_overflow",
] as const;
export type ModelErrorCode = (typeof MODEL_ERROR_CODES)[number];

/**
 * 每个 provider 的来源（SIG-234 从 model-access 下沉：核心的 Run 记录与压缩记录按它记来源）。用完整 Record：`MODEL_PROVIDERS` 加新成员时这里编译报错，
 * 逼着逐个声明，不能靠默认值混进 `preset`。
 */
const ORIGIN_OF_PROVIDER: Readonly<Record<ModelProvider, ModelOrigin>> = {
  anthropic: "preset",
  openai: "preset",
  deepseek: "preset",
  openrouter: "preset",
  kimi: "preset",
  glm: "preset",
  opencode_go: "preset",
  custom: "custom",
};

/**
 * 由 Run 记下的 provider 得出模型来源；认不出的一律 `custom`（fail-closed，ADR-0241 §5）。自定义端点的 Run 恒记 `custom`，不按 Base URL
 * 推断成预设服务商：用户可以把 OpenRouter 的地址填成自定义端点，推断会让闸放行。
 */
export function modelOriginOfProvider(provider: string): ModelOrigin {
  return Object.hasOwn(ORIGIN_OF_PROVIDER, provider)
    ? ORIGIN_OF_PROVIDER[provider as ModelProvider]
    : "custom";
}

/**
 * 一把 key 失效的影响范围（ADR-0241 §2，SIG-234 从 model-access 下沉）：服务端 `/me` 算好下发，两壳的修复卡、暂停原因、bot 行与核心的聊天输入锁
 * 都读这一份。只有被槽引用的凭证才算失效，影响到的只有那个槽和走它的 Routine。
 */
export interface KeyFailure {
  readonly credentialId: string;
  readonly provider: ModelProvider;
  /** 自定义端点的名称（文案点名用）；预设服务商为 null。 */
  readonly endpointName: string | null;
  /** 凭证存的区域（充值页按它选）；null = 不分区或没记下，充值页回退国际区。 */
  readonly region: ProviderRegion | null;
  readonly reason: "invalid_key" | "out_of_credit";
  /** 状态变成失效的时刻。 */
  readonly since: string;
  /** 对话槽引用这把 key：聊天输入锁住。 */
  readonly chat: boolean;
  /** 巡检槽引用这把 key。 */
  readonly check: boolean;
  /** 被暂停的开着的 Routine 数（走上面这些槽的）。 */
  readonly pausedRoutines: number;
  readonly pausedBotIds: readonly string[];
}

/** 锁住聊天输入的那把 key；null = 对话槽没事。 */
export function chatKeyFailure(failures: readonly KeyFailure[]): KeyFailure | null {
  return failures.find((failure) => failure.chat) ?? null;
}
