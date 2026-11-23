import { z } from "zod";

import {
  contextThresholdsValid,
  DEFAULT_CONTEXT_THRESHOLDS,
  DEFAULT_TOOL_SEARCH_PER_RUN,
  type ContextThresholds,
  type ContextThresholdsConfig,
} from "@sigla/agent-harness";
import { safeBN } from "@sigla/shared-kernel/server";

// KV `BOT_CONFIG` 的配置值（SIGLA-1648 §3 + SIGLA-1649 裁决 3）。KV 只放配置、最终一致（≤ 60 s 生效）；
// `paused` 读失败 / 缺键 / 形状不对一律 fail-closed（视为暂停）。访问不设白名单：测试人数由 TestFlight 控制（SIGLA-1666）。

export const BOT_CONFIG_KEYS = {
  paused: "paused",
  quota: "quota",
  hlRedline: "hlRedline",
  hosted: "hosted",
  hostedModels: "hostedModels",
  hostedCircuit: "hostedCircuit",
  features: "features",
  contextBudget: "contextBudget",
  nightlyEval: "nightlyEval",
  computer: "computer",
  computerCircuit: "computerCircuit",
  /** 所有者 DO 存储硬上限（ADR-0328 §4），解析见 `calculators/ownerStorageCap.ts`。 */
  ownerStorage: "ownerStorage",
  /** 桌面节点运维开关（SIGLA-2245，规格 `docs/bot/desktop-node.md` §11），解析见 `desktop/desktopConfig.ts`。 */
  desktop: "desktop",
  /** connector 出网令牌桶（SIGLA-2391），解析见 `connectors/connectorConfig.ts`。 */
  connectors: "connectors",
  /** Routine 入站 webhook 的 DO 内限额（SIGLA-2444，ADR-0305 §7），解析见 {@link webhookLimitsOf}。 */
  webhook: "webhook",
  /** Channel 入站限额（SIGLA-2473，ADR-0306 §8），解析见 {@link channelLimitsOf}。 */
  channel: "channel",
} as const;

/**
 * KV `BOT_CONFIG.features`：按需开放的功能开关（SIGLA-1996 起）。形状 `{ v: 1, customEndpoints?: boolean, routineIsolation?: boolean }`，多余键放过。读失败 / 缺键 /
 * 形状不对 → 全关：开关只放行，读不懂不能把未开放的功能放出去。
 */
export const FeaturesConfigSchema = z.looseObject({
  v: z.literal(1),
  customEndpoints: z.boolean().optional(),
  routineIsolation: z.boolean().optional(),
});

/** 自定义端点的开放开关（ADR-0241 §4），缺省关。 */
export function customEndpointsEnabledOf(raw: unknown): boolean {
  const parsed = FeaturesConfigSchema.safeParse(raw);
  return parsed.success && parsed.data.customEndpoints === true;
}

/**
 * Routine 不受聊天污染牵连的上线开关（ADR-0242 §11 / 2026-11-05 修订，SIGLA-2014）：开 = Routine Run 的污染位只按窄视图里实际有的内容判，
 * 同一 bot 的聊天读过网页不再让 Routine 降级；关（缺省）= 照旧按整段聊天上下文判，写意图人审。放开归 SIGLA-2027，mainnet 开启前由大佬确认。
 */
export function routineIsolationEnabledOf(raw: unknown): boolean {
  const parsed = FeaturesConfigSchema.safeParse(raw);
  return parsed.success && parsed.data.routineIsolation === true;
}

export const PausedSchema = z.strictObject({
  v: z.literal(1),
  paused: z.boolean(),
  reason: z.string().optional(),
});
export type Paused = z.infer<typeof PausedSchema>;

/**
 * KV `BOT_CONFIG.quota`（SIGLA-1648 §3）：各键归各自票、按需增补，多余键放过。读失败 / 缺键 / 形状不对 → 代码内缺省值
 *（「配额用代码内默认值」）。
 */
export const QuotaConfigSchema = z.looseObject({
  v: z.literal(1),
  searchPerDay: z.int().min(0).optional(),
  maxActiveRoutines: z.int().min(0).optional(),
  pushPerDay: z.int().min(0).optional(),
  cooldownMin: z.int().min(0).optional(),
  /** 每 Run 的 `tool_search` 次数上限（ADR-0294 §5，SIGLA-2388），缺省见 `@sigla/agent-harness` 的 `DEFAULT_TOOL_SEARCH_PER_RUN`。 */
  toolSearchPerRun: z.int().min(1).max(20).optional(),
  /** 每 Run 的 `read_skill` 次数上限（ADR-0307 §4.2，SIGLA-2480），缺省见 `tools/core/readSkillTool.ts`。 */
  readSkillPerRun: z.int().min(1).max(20).optional(),
});

/** 每 Run 的 `tool_search` 次数上限：KV `quota.toolSearchPerRun`，读失败 / 缺键 / 形状不对用 harness 的缺省值（ADR-0294 §5）。 */
export function toolSearchPerRunOf(raw: unknown): number {
  const parsed = QuotaConfigSchema.safeParse(raw);
  return parsed.success
    ? (parsed.data.toolSearchPerRun ?? DEFAULT_TOOL_SEARCH_PER_RUN)
    : DEFAULT_TOOL_SEARCH_PER_RUN;
}

/** 每所有者开着的 Routine 上限缺省值；KV `quota.maxActiveRoutines` 可覆盖。 */
export const DEFAULT_MAX_ACTIVE_ROUTINES = 20;

export function maxActiveRoutinesOf(raw: unknown): number {
  const parsed = QuotaConfigSchema.safeParse(raw);
  return parsed.success
    ? (parsed.data.maxActiveRoutines ?? DEFAULT_MAX_ACTIVE_ROUTINES)
    : DEFAULT_MAX_ACTIVE_ROUTINES;
}

/** 每所有者每 UTC 日的推送上限缺省值（SIGLA-1625）；KV `quota.pushPerDay` 可覆盖。系统通知不计入。 */
export const DEFAULT_PUSH_PER_DAY = 30;
/** 同一 Routine 两次推送之间的冷却（分钟）缺省值；KV `quota.cooldownMin` 可覆盖。冷却只拦推送，不拦 Run。 */
export const DEFAULT_PUSH_COOLDOWN_MIN = 60;

export interface PushQuota {
  readonly perDay: number;
  readonly cooldownMin: number;
}

export function pushQuotaOf(raw: unknown): PushQuota {
  const parsed = QuotaConfigSchema.safeParse(raw);
  const quota = parsed.success ? parsed.data : undefined;
  return {
    perDay: quota?.pushPerDay ?? DEFAULT_PUSH_PER_DAY,
    cooldownMin: quota?.cooldownMin ?? DEFAULT_PUSH_COOLDOWN_MIN,
  };
}

/**
 * KV `BOT_CONFIG.hlRedline`（SIGLA-1619 / SIGLA-1665）：HL 两条红线的阈值。每 colo 的权重预算 = 该 colo DO 出口 IPv4 数 ×
 * HL 每 IP 1200 权重 / 分钟（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits）；
 * 出口数取 FINDINGS-S2 §2.1 实测（HKG / 悉尼最小，各 4 个）。读失败 / 缺键 / 形状不对 → 代码内缺省值。
 */
export const HlRedlineConfigSchema = z.looseObject({
  v: z.literal(1),
  /** colo（IATA 三字码）→ 权重预算 / 分钟。 */
  coloBudgetPerMin: z.record(z.string().regex(/^[A-Z]{3}$/), z.int().positive()).optional(),
  /** 表里没有的 colo 用这个预算。 */
  defaultBudgetPerMin: z.int().positive().optional(),
  /** 权重红线：过去 1 h 峰值分钟权重 > 预算 × 该比例。 */
  weightRatio: z.number().gt(0).max(1).optional(),
  /** 429 红线：当日 REST 429 率 > 该比例。 */
  rateLimitedRatio: z.number().gt(0).max(1).optional(),
  /** 当日请求数不足这个数的 colo 不判 429 率（样本太小，1 次 429 就是 100%）。 */
  minRequestsForRate: z.int().min(1).optional(),
});

/** HL 每 IP 每分钟 1200 权重；FINDINGS-S2 实测最小出口池 4 个 IPv4（HKG / 悉尼）。 */
const MIN_POOL_BUDGET_PER_MIN = 4 * 1200;

export const DEFAULT_HL_REDLINE: HlRedlineConfig = {
  coloBudgetPerMin: { HKG: MIN_POOL_BUDGET_PER_MIN, SYD: MIN_POOL_BUDGET_PER_MIN },
  // 没实测过的 colo 按最小池估：宁可早报，不漏报。
  defaultBudgetPerMin: MIN_POOL_BUDGET_PER_MIN,
  weightRatio: 0.5,
  rateLimitedRatio: 0.01,
  minRequestsForRate: 100,
};

export interface HlRedlineConfig {
  readonly coloBudgetPerMin: Readonly<Record<string, number>>;
  readonly defaultBudgetPerMin: number;
  readonly weightRatio: number;
  readonly rateLimitedRatio: number;
  readonly minRequestsForRate: number;
}

export function hlRedlineOf(raw: unknown): HlRedlineConfig {
  const parsed = HlRedlineConfigSchema.safeParse(raw);
  if (!parsed.success) return DEFAULT_HL_REDLINE;
  const config = parsed.data;
  return {
    coloBudgetPerMin: config.coloBudgetPerMin ?? DEFAULT_HL_REDLINE.coloBudgetPerMin,
    defaultBudgetPerMin: config.defaultBudgetPerMin ?? DEFAULT_HL_REDLINE.defaultBudgetPerMin,
    weightRatio: config.weightRatio ?? DEFAULT_HL_REDLINE.weightRatio,
    rateLimitedRatio: config.rateLimitedRatio ?? DEFAULT_HL_REDLINE.rateLimitedRatio,
    minRequestsForRate: config.minRequestsForRate ?? DEFAULT_HL_REDLINE.minRequestsForRate,
  };
}

/**
 * KV `BOT_CONFIG.hosted`（ADR-0239）：托管模型的运营参数，各键归各自票、多余键放过。读失败 / 缺键 / 形状不对 → 代码内缺省。
 * - `dailyAllowanceMicroUsd`：`free` 档每日额度的运营覆盖（micro-USD 整数）。付费档按权益快照的 `bot.platform_allowance_daily`，
 *   不受它影响（SIGLA-1950，`dailyAllowanceMicroUsdFor`）。
 * - `starterAllowanceMicroUsd`：起步额度金额的运营覆盖（micro-USD 整数，SIGLA-1947）。缺键 = null，由 billing 用自己的缺省
 *   （$0.5）；只在某用户首次领取时生效，超出 billing 的 $1 上限由 billing 回落缺省。
 * - `routineSharePercent`：Routine 来源花费至多占当日可用总额的百分比（0–100 整数，SIGLA-1949）。单独校验，与别的键互不连累。
 * - `dailyBudgetUsd` / `providerBalanceAlert`：平台日预算（美元十进制串，SIGLA-1951）/ provider 预付余额告警阈值（币种 → 十进制串的映射，SIGLA-2119），各自单独校验。
 */
export const HostedConfigSchema = z.looseObject({
  v: z.literal(1),
  dailyAllowanceMicroUsd: z.int().min(0).optional(),
  starterAllowanceMicroUsd: z.int().min(1).optional(),
  routineSharePercent: z.unknown().optional(),
});

/** 非负美元十进制串（金额只收字符串，不以 `number` 进来，铁律 3）。 */
const UsdAmountSchema = z.string().regex(/^\d+(\.\d+)?$/);

/**
 * KV `BOT_CONFIG.computer`（规格 `docs/bot/computer.md` §10）：云电脑运营参数，一个对象、代码缺省 + KV 覆盖，各键归各自的票、
 * 多余键放过；读失败 / 形状不对 → 全用缺省（fail-closed 到缺省，不放大上限）。
 * - `bootTimeoutSec`：起机（含从待机唤醒）上限，超时回 `computer_unavailable`（ADR-0257 §7，缺省 60 s）。
 * - `idleStandbySec`：最后一次调用结束且无在用 Run 满这么久即入待机（ADR-0254 §3，缺省 5 min）。
 * - `dailyBudgetUsd`：平台云电脑日预算（美元十进制串，ADR-0255 §8；`"0"` = 只关云电脑）。
 * - `maxConcurrent`：所有者同时在跑的 `computer__*` 调用上限（ADR-0254 §5 / ADR-0259 §6，缺省 4）。
 * - `placeOrdersMax`：`hl__place_orders` 一批至多几笔，归 trade-execution 解析（`placeOrdersMaxOf`，SIG-87），这里多余键放过。
 */
export const ComputerConfigSchema = z.looseObject({
  v: z.literal(1),
  bootTimeoutSec: z.int().min(1).max(300).optional(),
  idleStandbySec: z.int().min(1).max(3600).optional(),
  dailyBudgetUsd: UsdAmountSchema.optional(),
  /** 并发上限（ADR-0254 §5）：缺省 4；放到 16 够用，再大没有意义（单机就是 4 个 Run 的争抢）。 */
  maxConcurrent: z.int().min(1).max(16).optional(),
  /** 产物单文件上限（MB，ADR-0257 §8）：缺省 25，上限放到 100（再大不该走聊天挂卡）。 */
  artifactMaxMb: z.int().min(1).max(100).optional(),
  /** 每 Run 产物个数上限（ADR-0257 §8）：缺省 10，上限 50。 */
  artifactsPerRun: z.int().min(1).max(50).optional(),
  /** 单个所有者 `BotOwner` DO 存储告警线（MB，ADR-0258 §6）：缺省 2048；超线只告警。拦截归硬上限（KV `ownerStorage`，ADR-0328 §4）。 */
  ownerStorageWarnMb: z.int().min(1).max(10_240).optional(),
});

export const DEFAULT_COMPUTER_BOOT_TIMEOUT_SEC = 60;
export const DEFAULT_COMPUTER_IDLE_STANDBY_SEC = 300;
/** 并发上限缺省 4（ADR-0254 §5 / ADR-0259 §6）：聊天至少留 2 条（Routine 的子上限属阶段 ②）。 */
export const DEFAULT_COMPUTER_MAX_CONCURRENT = 4;
/** 产物单文件上限缺省 25 MB（ADR-0257 §8）。 */
export const DEFAULT_COMPUTER_ARTIFACT_MAX_MB = 25;
/** 每 Run 产物个数缺省 10（ADR-0257 §8）。 */
export const DEFAULT_COMPUTER_ARTIFACTS_PER_RUN = 10;
/** 单个所有者 DO 存储告警线缺省 2 GB（ADR-0258 §6）：超线只告警、不拦截。 */
export const DEFAULT_COMPUTER_OWNER_STORAGE_WARN_MB = 2_048;

/**
 * 云电脑日预算缺省 $30 / UTC 日（与托管同水位：`standard-1` 最坏约 $0.074 / 小时，$30 ≈ 400 机时）。运营按 KV 调，`"0"` = 只关云电脑。
 */
export const DEFAULT_COMPUTER_DAILY_BUDGET_USD = "30";

const ComputerDailyBudgetConfigSchema = z.looseObject({
  v: z.literal(1),
  dailyBudgetUsd: UsdAmountSchema,
});

/** 云电脑日预算（美元十进制串）：KV `computer.dailyBudgetUsd`；缺键 / 读失败 / 非法 → 缺省 30（ADR-0255 §8）。 */
export function computerDailyBudgetUsdOf(raw: unknown): string {
  const parsed = ComputerDailyBudgetConfigSchema.safeParse(raw);
  return parsed.success ? parsed.data.dailyBudgetUsd : DEFAULT_COMPUTER_DAILY_BUDGET_USD;
}

/** 空闲入待机阈值（毫秒）。 */
export function computerIdleStandbyMsOf(raw: unknown): number {
  const parsed = ComputerConfigSchema.safeParse(raw);
  const seconds =
    (parsed.success ? parsed.data.idleStandbySec : undefined) ?? DEFAULT_COMPUTER_IDLE_STANDBY_SEC;
  return seconds * 1000;
}

/** 起机上限（毫秒）。 */
export function computerBootTimeoutMsOf(raw: unknown): number {
  const parsed = ComputerConfigSchema.safeParse(raw);
  const seconds =
    (parsed.success ? parsed.data.bootTimeoutSec : undefined) ?? DEFAULT_COMPUTER_BOOT_TIMEOUT_SEC;
  return seconds * 1000;
}

/** 所有者同时在跑的 `computer__*` 调用上限（ADR-0254 §5）：KV `computer.maxConcurrent`，缺键 / 读失败 / 非法用缺省 4。 */
export function computerMaxConcurrentOf(raw: unknown): number {
  const parsed = ComputerConfigSchema.safeParse(raw);
  return (
    (parsed.success ? parsed.data.maxConcurrent : undefined) ?? DEFAULT_COMPUTER_MAX_CONCURRENT
  );
}

export interface ComputerArtifactLimits {
  /** 单文件字节上限。 */
  readonly maxBytes: number;
  /** 每 Run 至多几个产物。 */
  readonly perRun: number;
}

/** 产物上限（ADR-0257 §8）：KV `computer.artifactMaxMb` / `artifactsPerRun`，缺键 / 读失败 / 非法用缺省 25 MB / 10。 */
export function computerArtifactLimitsOf(raw: unknown): ComputerArtifactLimits {
  const parsed = ComputerConfigSchema.safeParse(raw);
  const maxMb =
    (parsed.success ? parsed.data.artifactMaxMb : undefined) ?? DEFAULT_COMPUTER_ARTIFACT_MAX_MB;
  const perRun =
    (parsed.success ? parsed.data.artifactsPerRun : undefined) ??
    DEFAULT_COMPUTER_ARTIFACTS_PER_RUN;
  return { maxBytes: maxMb * 1024 * 1024, perRun };
}

/**
 * 单个所有者 `BotOwner` DO 存储告警线（字节）：KV `computer.ownerStorageWarnMb`，缺键 / 读失败 / 非法用缺省 2 GB
 *（ADR-0258 §6）。超线只告警，不拦截任何调用。
 */
export function computerOwnerStorageWarnBytesOf(raw: unknown): number {
  const parsed = ComputerConfigSchema.safeParse(raw);
  const megabytes =
    (parsed.success ? parsed.data.ownerStorageWarnMb : undefined) ??
    DEFAULT_COMPUTER_OWNER_STORAGE_WARN_MB;
  return megabytes * 1024 * 1024;
}

/**
 * `free` 档每日平台额度（micro-USD 整数的十进制串）：SIGLA-1942 裁决 $0.10 / UTC 日，同权益 `bot.platform_allowance_daily` 的
 * free 种子；权益与 KV 都没给时的兜底。金额出了 zod 即转十进制串，不以 `number` 往下传（铁律 3）。
 */
export const DEFAULT_DAILY_ALLOWANCE_MICRO_USD = "100000";

/** `free` 档每日额度的运营覆盖（micro-USD 整数的十进制串）；缺键 / 读失败 / 形状不对 → null（按权益 / 缺省）。 */
export function dailyAllowanceOverrideMicroUsdOf(raw: unknown): string | null {
  const parsed = HostedConfigSchema.safeParse(raw);
  const value = parsed.success ? parsed.data.dailyAllowanceMicroUsd : undefined;
  return value === undefined ? null : String(value);
}

/** 起步额度金额覆盖（micro-USD 整数的十进制串）；缺键 / 读失败 / 形状不对 → null（用 billing 缺省）。 */
export function starterAllowanceMicroUsdOf(raw: unknown): string | null {
  const parsed = HostedConfigSchema.safeParse(raw);
  const value = parsed.success ? parsed.data.starterAllowanceMicroUsd : undefined;
  return value === undefined ? null : String(value);
}

/** Routine 日内上限占比缺省 50%（ADR-0239 §5；SIGLA-1942 裁决维持）。 */
export const DEFAULT_ROUTINE_SHARE_PERCENT = "50";

/** 只认版本 + 占比本身：别的键写坏不连累它，它写坏也不连累别的键。 */
const RoutineShareConfigSchema = z.looseObject({
  v: z.literal(1),
  routineSharePercent: z.int().min(0).max(100),
});

/** 占比（0–100 整数的十进制串）；缺键 / 读失败 / 越界 / 非整数 → 缺省 50。 */
export function routineSharePercentOf(raw: unknown): string {
  const parsed = RoutineShareConfigSchema.safeParse(raw);
  return parsed.success ? String(parsed.data.routineSharePercent) : DEFAULT_ROUTINE_SHARE_PERCENT;
}

/** 平台日预算缺省 $30 / UTC 日（SIGLA-1942 裁决，约 300 个活跃用户把每日额度用满）。 */
export const DEFAULT_HOSTED_DAILY_BUDGET_USD = "30";

const DailyBudgetConfigSchema = z.looseObject({ v: z.literal(1), dailyBudgetUsd: UsdAmountSchema });

/** 平台日预算（美元十进制串）：KV `hosted.dailyBudgetUsd`；缺键 / 读失败 / 非法 → 缺省 30（SIGLA-1951）。 */
export function hostedDailyBudgetUsdOf(raw: unknown): string {
  const parsed = DailyBudgetConfigSchema.safeParse(raw);
  return parsed.success ? parsed.data.dailyBudgetUsd : DEFAULT_HOSTED_DAILY_BUDGET_USD;
}

/**
 * provider 预付余额告警阈值缺省（币种 → 十进制串，SIGLA-2119）：USD $100 沿用 SIGLA-1942 裁决（充 $300、低于 $100 告警），
 * CNY ¥700 是同一水位按约 7 的汇率折的（DeepSeek 人民币账户只返回 CNY）。验证只比同币种，不做汇率换算。
 */
export const DEFAULT_PROVIDER_BALANCE_ALERT: Readonly<Record<string, string>> = {
  CNY: "700",
  USD: "100",
};

const BalanceAlertConfigSchema = z.looseObject({
  v: z.literal(1),
  providerBalanceAlert: z.record(z.string(), z.unknown()),
});

/**
 * provider 余额告警阈值（币种 → 十进制串）：KV `hosted.providerBalanceAlert`。逐币种校验，非法项丢弃；整键缺 / 读失败 /
 * 形状不对 / 没有任何合法项 → 缺省。
 */
export function providerBalanceAlertOf(raw: unknown): Readonly<Record<string, string>> {
  const parsed = BalanceAlertConfigSchema.safeParse(raw);
  if (!parsed.success) return DEFAULT_PROVIDER_BALANCE_ALERT;
  const valid: Record<string, string> = {};
  for (const [currency, threshold] of Object.entries(parsed.data.providerBalanceAlert)) {
    const amount = UsdAmountSchema.safeParse(threshold);
    if (amount.success) valid[currency] = amount.data;
  }
  return Object.keys(valid).length > 0 ? valid : DEFAULT_PROVIDER_BALANCE_ALERT;
}

/** staging nightly eval 单次花费上限 $2（SIGLA-2017，ADR-0242「验收」C 层），也是 KV 能设的最大值。 */
export const NIGHTLY_EVAL_BUDGET_USD = "2";

const NightlyEvalConfigSchema = z.looseObject({ v: z.literal(1), budgetUsd: UsdAmountSchema });

/**
 * nightly eval 单次花费上限（美元十进制串）：KV `nightlyEval.budgetUsd` 只能往下调（超预算反证、临时省钱），高于 $2 / 缺键 / 读失败 / 非法
 * 一律按 $2——上限不能靠改 KV 放大。
 */
export function nightlyEvalBudgetUsdOf(raw: unknown): string {
  const parsed = NightlyEvalConfigSchema.safeParse(raw);
  if (!parsed.success) return NIGHTLY_EVAL_BUDGET_USD;
  return safeBN(parsed.data.budgetUsd).lt(NIGHTLY_EVAL_BUDGET_USD)
    ? parsed.data.budgetUsd
    : NIGHTLY_EVAL_BUDGET_USD;
}

/**
 * 平台软闸的熔断标记（KV `hostedCircuit` / `computerCircuit`，ADR-0239 §8 / ADR-0255 §8）：两个熔断同一机制、分开的键，形状相同。
 * 只由各自的聚合 cron 写（每 5 分钟整键覆盖）——与运营手改的参数键（`hosted` / `computer`）分开，免得 cron 的读改写把运营刚写的参数
 * 用 KV 旧值盖回去。其余字段是这一次判定的依据，供运营排查。
 */
export const BudgetCircuitStateSchema = z.looseObject({
  v: z.literal(1),
  paused: z.boolean(),
  /** 判定所在的 UTC 日。 */
  day: z.string(),
  spentUsd: z.string(),
  budgetUsd: z.string(),
  checkedAt: z.string(),
  /** 最近一次已投递（或无需投递）告警时的熔断态：与 `paused` 不同 = 那次翻转的告警还欠着，下一次判定重投。 */
  notifiedPaused: z.boolean().optional(),
});
export type BudgetCircuitState = z.infer<typeof BudgetCircuitStateSchema>;

/** 熔断的放行结论：`paused` = 该面回 `*_unavailable`。 */
export type CircuitState = "paused" | "ok";

/**
 * KV `hostedCircuit` / `computerCircuit` 的原始值（`undefined` = 读失败，`null` = 缺键）→ 放行结论。读失败 / 形状不对 fail-closed；
 * 缺键 = cron 还没判过（新环境首个 5 分钟 / 本地没有 Analytics SQL），没有超预算的证据，放行——物理上限仍是 provider 预付余额 / 平台
 * 花费本身。
 * ⚠️ 改形状（`v` 升版）要先发读端：旧 DO 读不懂新形状即 fail-closed，托管与云电脑一起停摆。
 */
function budgetCircuitOf(raw: unknown): CircuitState {
  if (raw === null) return "ok";
  const parsed = BudgetCircuitStateSchema.safeParse(raw);
  return !parsed.success || parsed.data.paused ? "paused" : "ok";
}

/** 托管熔断（KV `hostedCircuit`）：`paused` = 托管聊天回 `hosted_unavailable`、托管 Routine 不生效；BYOK 不受影响。 */
export function hostedCircuitOf(raw: unknown): CircuitState {
  return budgetCircuitOf(raw);
}

/** 云电脑熔断（KV `computerCircuit`）：`paused` = 不起新机、`computer__*` 回 `computer_unavailable`；托管聊天不受影响。 */
export function computerCircuitOf(raw: unknown): CircuitState {
  return budgetCircuitOf(raw);
}

/** 入口放行结论（不含所有者状态——那归所有者 DO）：全局 kill switch 是唯一的平台级闸。 */
export type BotAccess = "paused" | "ok";

/** KV `paused` 的原始值（`undefined` = 读失败，`null` = 缺键）→ 放行结论；读不懂一律当暂停。 */
export function resolveBotAccess(paused: unknown): BotAccess {
  const parsed = PausedSchema.safeParse(paused);
  return !parsed.success || parsed.data.paused ? "paused" : "ok";
}

const TokenCountSchema = z.int().min(0);

const ContextThresholdsOverrideSchema = z.looseObject({
  softTokens: TokenCountSchema.optional(),
  hardTokens: TokenCountSchema.optional(),
  tailTokens: TokenCountSchema.optional(),
});

const ContextBudgetConfigSchema = z.looseObject({
  v: z.literal(1),
  hosted: z.unknown().optional(),
  byok: z.unknown().optional(),
});

/** 一档的覆盖：没写的键沿用缺省，合起来要满足 `尾部 + 基线 < 软阈值 < 硬上限`，否则整档回退缺省（压缩后仍超软阈值会反复压缩）。 */
function thresholdsOf(raw: unknown, fallback: ContextThresholds): ContextThresholds {
  if (raw === undefined) return fallback;
  const parsed = ContextThresholdsOverrideSchema.safeParse(raw);
  if (!parsed.success) return fallback;
  const merged: ContextThresholds = {
    softTokens: parsed.data.softTokens ?? fallback.softTokens,
    hardTokens: parsed.data.hardTokens ?? fallback.hardTokens,
    tailTokens: parsed.data.tailTokens ?? fallback.tailTokens,
  };
  return contextThresholdsValid(merged) ? merged : fallback;
}

/**
 * KV `BOT_CONFIG.contextBudget`（ADR-0242 §6，SIGLA-2006）：`{ v: 1, hosted?: {...}, byok?: {...} }`，两档各自校验、互不连累。读失败 / 缺键 /
 * 形状不对 / 不满足 `尾部 + 基线 < 软阈值 < 硬上限` → 该档代码缺省。
 */
export function contextThresholdsOf(raw: unknown): ContextThresholdsConfig {
  const parsed = ContextBudgetConfigSchema.safeParse(raw);
  if (!parsed.success) return DEFAULT_CONTEXT_THRESHOLDS;
  return {
    hosted: thresholdsOf(parsed.data.hosted, DEFAULT_CONTEXT_THRESHOLDS.hosted),
    byok: thresholdsOf(parsed.data.byok, DEFAULT_CONTEXT_THRESHOLDS.byok),
  };
}

/**
 * KV `BOT_CONFIG.webhook`（SIGLA-2444，ADR-0305 §7）：`{ v: 1, dailyAcceptedPerRoutine?, queueDepth? }`，多余键放过。读失败 / 缺键 /
 * 形状不对 → 代码内缺省（每 Routine 每 UTC 日接受 200 封、FIFO 深 5）。突发层（Worker `ratelimits`）的数值在 wrangler 配置里，不在这里。
 */
export const WebhookConfigSchema = z.looseObject({
  v: z.literal(1),
  dailyAcceptedPerRoutine: z.int().min(0).optional(),
  queueDepth: z.int().min(0).max(50).optional(),
});

export const DEFAULT_WEBHOOK_DAILY_ACCEPTED_PER_ROUTINE = 200;
export const DEFAULT_WEBHOOK_QUEUE_DEPTH = 5;

export interface WebhookLimits {
  /** 每 Routine 每 UTC 日至多接受（`accepted` + `queued`）几封；超出 429 `DAILY_LIMIT`。托管与 BYOK 同限。 */
  readonly dailyAcceptedPerRoutine: number;
  /** 同一 Routine 在跑一个 Run 时至多再排几封；满回 429 `ROUTINE_BUSY`。 */
  readonly queueDepth: number;
}

export function webhookLimitsOf(raw: unknown): WebhookLimits {
  const parsed = WebhookConfigSchema.safeParse(raw);
  return {
    dailyAcceptedPerRoutine:
      (parsed.success ? parsed.data.dailyAcceptedPerRoutine : undefined) ??
      DEFAULT_WEBHOOK_DAILY_ACCEPTED_PER_ROUTINE,
    queueDepth:
      (parsed.success ? parsed.data.queueDepth : undefined) ?? DEFAULT_WEBHOOK_QUEUE_DEPTH,
  };
}

/**
 * KV `BOT_CONFIG.channel`（SIGLA-2473，ADR-0306 §8）：`{ v: 1, telegramMessagesPerMinute? }`，多余键放过。读失败 / 缺键 / 形状不对 →
 * 代码内缺省（每 Telegram 身份每分钟 10 条）。Worker `ratelimits` 那层硬顶（每分钟 30）在 wrangler 配置里，KV 只能往下调。
 */
export const ChannelConfigSchema = z.looseObject({
  v: z.literal(1),
  telegramMessagesPerMinute: z.int().min(1).max(30).optional(),
});

export const DEFAULT_TELEGRAM_MESSAGES_PER_MINUTE = 10;

export interface ChannelLimits {
  /** 每个 Telegram 身份每分钟至多进几条（超出这一分钟只提示一次，不进所有者 DO）。 */
  readonly telegramMessagesPerMinute: number;
}

export function channelLimitsOf(raw: unknown): ChannelLimits {
  const parsed = ChannelConfigSchema.safeParse(raw);
  return {
    telegramMessagesPerMinute:
      (parsed.success ? parsed.data.telegramMessagesPerMinute : undefined) ??
      DEFAULT_TELEGRAM_MESSAGES_PER_MINUTE,
  };
}
