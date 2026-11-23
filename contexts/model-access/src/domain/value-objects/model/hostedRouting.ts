import { z } from "zod";

import { PRESET_PROVIDERS, type PresetProvider } from "@sigla/agent-tooling";

import { hostedPricing } from "./hostedPricing";
import { isCatalogModel, isNoTrainingProvider } from "./modelCatalog";

// 托管模型的用途路由（ADR-0239 §2）：按档位 × 用途各一组有序候选 (provider, 模型 id)，候选必须在模型白名单内且托管有价（静态价或
// 影子价，`hostedPricing`；扣额度才有口径，ADR-0312 §3）。首选候选不可用时同一次调用换下一候选（SIGLA-1950，`failoverLanguageModel`）。
// - `standard`：三格首选 OpenCode Go 的 `deepseek-v4.1-flash`（经固定 IP 中转，按影子价扣额度），DeepSeek 直连 `deepseek-flash`
//   后备（ADR-0312 §1，修订 SIGLA-1944 的「只直连 DeepSeek」）；
// - `premium`：权益 `bot.hosted_premium_model` 开着的付费档（ADR-0239 §6），首选 `deepseek-v4-pro`、`deepseek-flash` 兜底。
// `routine` = Routine 来源的 Run（SIGLA-1949）；`compaction` = 线程压缩的摘要请求（不是 Run，ADR-0242 §8），`premium` 只用 `deepseek-flash`。KV `BOT_CONFIG.hostedModels` 逐档位 × 用途覆盖，改 KV 不发版。
// `no_training`（ADR-0299 §5，SIGLA-2397）：bot 在任一 `no_training` connector 上有 read 及以上授予时，它的 `chat` 与 `routine` 调用都改走这一格
//（按 bot 粘住，不按 Run 切）；候选只能是不训练的模型（`isNoTrainingProvider`），缺省 OpenRouter ZDR 上的 `deepseek/deepseek-v4.1-flash`。
// 扣账仍按原用途（Routine 日内上限照算）。压缩不走它：摘要输入里读过不可训练内容的 Run 按污染 Run 隔离（编排器按 tool 调用判，
// ADR-0299 §4），摘要模型看不到这类内容。

export interface HostedCandidate {
  readonly provider: PresetProvider;
  readonly modelId: string;
}

const HOSTED_PURPOSES = ["chat", "routine", "compaction"] as const;
export type HostedPurpose = (typeof HOSTED_PURPOSES)[number];

/** 路由表的格：三个用途 + 不可训练内容的 `no_training`（只给 `chat` / `routine` 换路由，不是扣账口径）。 */
const HOSTED_ROUTE_KEYS = [...HOSTED_PURPOSES, "no_training"] as const;
export type HostedRouteKey = (typeof HOSTED_ROUTE_KEYS)[number];

/** 托管档位：由所有者的权益快照决定（`hostedEntitlementOf`）。 */
export type HostedTier = "standard" | "premium";

export type HostedPurposeRoutes = Readonly<Record<HostedRouteKey, readonly HostedCandidate[]>>;
export type HostedRoutes = Readonly<Record<HostedTier, HostedPurposeRoutes>>;

const FLASH: HostedCandidate = { provider: "deepseek", modelId: "deepseek-flash" };
const GO_FLASH: HostedCandidate = { provider: "opencode_go", modelId: "deepseek-v4.1-flash" };
const V4_PRO: HostedCandidate = { provider: "deepseek", modelId: "deepseek-v4-pro" };
const ZDR_FLASH: HostedCandidate = {
  provider: "openrouter",
  modelId: "deepseek/deepseek-v4.1-flash",
};

export const DEFAULT_HOSTED_ROUTES: HostedRoutes = {
  standard: {
    chat: [GO_FLASH, FLASH],
    routine: [GO_FLASH, FLASH],
    compaction: [GO_FLASH, FLASH],
    no_training: [ZDR_FLASH],
  },
  premium: {
    chat: [V4_PRO, FLASH],
    routine: [V4_PRO, FLASH],
    compaction: [FLASH],
    no_training: [ZDR_FLASH],
  },
};

/** 这次托管调用走哪一格：要不可训练内容的 bot 的 `chat` / `routine` 走 `no_training`，其余按用途。 */
export function hostedRouteKey(purpose: HostedPurpose, noTraining: boolean): HostedRouteKey {
  return noTraining && purpose !== "compaction" ? "no_training" : purpose;
}

/**
 * 部署可能没有的托管候选：OpenCode Go 只在配了中转的部署可用（mainnet 未开 / 本地留空时平台 key 回 null、解析时跳过，ADR-0312 §7）。
 * 每格必须另有一个不在此列的候选兜底（ADR-0312 §4「Go 侧任何故障退回直连」）：只剩它的格在没中转的部署上解析不出候选，托管 Run 全挂。
 */
const OPTIONAL_HOSTED_PROVIDERS: ReadonlySet<PresetProvider> = new Set(["opencode_go"]);

const CandidatesSchema = z
  .array(z.strictObject({ provider: z.enum(PRESET_PROVIDERS), modelId: z.string().min(1) }))
  .min(1)
  .refine((candidates) =>
    candidates.every(
      (c) => isCatalogModel(c.provider, c.modelId) && hostedPricing(c.provider, c.modelId) !== null,
    ),
  )
  .refine((candidates) => candidates.some((c) => !OPTIONAL_HOSTED_PROVIDERS.has(c.provider)));

const HostedModelsConfigSchema = z.looseObject({
  v: z.literal(1),
  premium: z.looseObject({}).optional(),
});

/**
 * KV `BOT_CONFIG.hostedModels` → 路由表。形状 `{ v: 1, chat?: [...], routine?: [...], compaction?: [...], no_training?: [...], premium?: { 同四格 } }`：
 * 顶层四格是 `standard` 档。逐档位 × 用途校验：非空、每个候选都在白名单内且托管有价、至少一个候选不是部署可能没有的（OpenCode Go，
 * 见 `OPTIONAL_HOSTED_PROVIDERS`）（`no_training` 另要求全是不训练的模型）；不过（或读失败 / 缺键 /
 * 版本不对）该格 fail-closed 用代码缺省，不连累别的格。
 */
export function hostedRoutesOf(raw: unknown): HostedRoutes {
  const config = HostedModelsConfigSchema.safeParse(raw);
  const routesOf = (tier: HostedTier, overrides: Record<string, unknown> | undefined) => {
    const routeOf = (key: HostedRouteKey): readonly HostedCandidate[] => {
      const parsed = CandidatesSchema.safeParse(overrides?.[key]);
      const valid =
        parsed.success &&
        (key !== "no_training" || parsed.data.every((c) => isNoTrainingProvider(c.provider)));
      return valid ? parsed.data : DEFAULT_HOSTED_ROUTES[tier][key];
    };
    return Object.fromEntries(
      HOSTED_ROUTE_KEYS.map((key) => [key, routeOf(key)]),
    ) as HostedPurposeRoutes;
  };
  if (!config.success) return DEFAULT_HOSTED_ROUTES;
  return {
    standard: routesOf("standard", config.data),
    premium: routesOf("premium", config.data.premium),
  };
}
