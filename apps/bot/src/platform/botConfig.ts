import type { ContextThresholdsConfig } from "@sigla/agent-harness";
import {
  BOT_CONFIG_KEYS,
  channelLimitsOf,
  computerArtifactLimitsOf,
  computerBootTimeoutMsOf,
  computerCircuitOf,
  computerDailyBudgetUsdOf,
  computerIdleStandbyMsOf,
  computerMaxConcurrentOf,
  computerOwnerStorageWarnBytesOf,
  contextThresholdsOf,
  customEndpointsEnabledOf,
  dailyAllowanceOverrideMicroUsdOf,
  hlRedlineOf,
  hostedCircuitOf,
  hostedDailyBudgetUsdOf,
  maxActiveRoutinesOf,
  nightlyEvalBudgetUsdOf,
  ownerStorageHardCapBytesOf,
  providerBalanceAlertOf,
  pushQuotaOf,
  resolveBotAccess,
  routineIsolationEnabledOf,
  routineSharePercentOf,
  searchPerDayOf,
  starterAllowanceMicroUsdOf,
  toolSearchPerRunOf,
  webhookLimitsOf,
  type BotAccess,
  type ChannelLimits,
  type CircuitState,
  type ComputerArtifactLimits,
  type HlRedlineConfig,
  type PushQuota,
  type WebhookLimits,
} from "@sigla/bot/server";
import {
  autoOwnWriteLimitsOf,
  connectorRateLimitOf,
  connectorRetentionConfigOf,
  customMcpConfigOf,
  maxConnectionsOf,
  releaseGatesOf,
  type AutoOwnWriteLimits,
  type ConnectorRateLimit,
  type ConnectorRetentionConfig,
  type CustomMcpConfig,
  type ReleaseGates,
} from "@sigla/connectors/server";
import {
  computerEgressPolicyOf,
  desktopConfigOf,
  type ComputerEgressPolicy,
  type DesktopConfig,
} from "@sigla/execution-target/server";
import { hostedRoutesOf, type HostedRoutes } from "@sigla/model-access/server";
import { readSkillPerRunOf } from "@sigla/skills/server";
import { placeOrdersMaxOf } from "@sigla/trade-execution/server";

/**
 * 读 KV `BOT_CONFIG.paused` 判定入口放行（SIGLA-1648 §3 / SIGLA-1649 裁决 3）：读失败记 `undefined` 交给 domain 判定
 * fail-closed（视为暂停）。不设白名单——测试人数由 TestFlight 控制（SIGLA-1666）。
 */
export async function readBotAccess(kv: KVNamespace): Promise<BotAccess> {
  return resolveBotAccess(await readJson(kv, BOT_CONFIG_KEYS.paused));
}

/** 自定义端点的开放开关：KV `features.customEndpoints`，读失败 / 缺键 / 形状不对一律关（SIGLA-1996）。 */
export async function readCustomEndpointsEnabled(kv: KVNamespace): Promise<boolean> {
  return customEndpointsEnabledOf(await readJson(kv, BOT_CONFIG_KEYS.features));
}

/**
 * Routine 不受聊天污染牵连的上线开关：KV `features.routineIsolation`，读失败 / 缺键 / 形状不对一律关（照旧降级，ADR-0242 §11，SIGLA-2014）。
 */
export async function readRoutineIsolationEnabled(kv: KVNamespace): Promise<boolean> {
  return routineIsolationEnabledOf(await readJson(kv, BOT_CONFIG_KEYS.features));
}

/** connector 出网令牌桶（SIGLA-2391）：KV `connectors.rateLimit`，读失败 / 缺键 / 形状不对用缺省（20 突发、60 / 分钟）。 */
export async function readConnectorRateLimit(kv: KVNamespace): Promise<ConnectorRateLimit> {
  return connectorRateLimitOf(await readJson(kv, BOT_CONFIG_KEYS.connectors));
}

/** 自加 MCP 的运维配置（SIGLA-2405）：KV `connectors.customMcp`，读失败 / 缺键 / 形状不对用缺省（启用 tool 40、内置资金锁名单）。 */
export async function readCustomMcpConfig(kv: KVNamespace): Promise<CustomMcpConfig> {
  return customMcpConfigOf(await readJson(kv, BOT_CONFIG_KEYS.connectors));
}

/** 每个 connector 的连接数上限（SIGLA-2393）：KV `connectors.maxConnectionsPerConnector`，读失败 / 缺键 / 形状不对用缺省 5。 */
export async function readMaxConnectionsPerConnector(kv: KVNamespace): Promise<number> {
  return maxConnectionsOf(await readJson(kv, BOT_CONFIG_KEYS.connectors));
}

/** 每个 KV binding 上次读成功的 `connectors` 原值（缺键也算读成功）：读失败时沿用。 */
const lastConnectorsConfig = new WeakMap<KVNamespace, { readonly raw: unknown }>();

/** 读失败又没有上次的值：所有 connector 一律关（紧急关停不能因 KV 抖动失效）。 */
const ALL_CLOSED: ReleaseGates = { isOpen: () => false };

/**
 * 发布闸 / 紧急关停（SIGLA-2402，ADR-0291 §3.6 / ADR-0298 §3）：KV `connectors.releaseGates`。带闸 connector 缺省关；缺键 / 形状不对按
 * 缺省（带闸关、其余开）。**读失败**与缺键分开（SIGLA-2380 review 第 4 条）：沿用本 isolate 上次读成功的值，没有就全关（fail-closed）——
 * 否则一次 KV 抖动会让运维刚拉下的紧急关停失效。所有者白名单只在 staging / 本地认（`siglaEnv` 认不出也不认）。
 */
export async function readConnectorReleaseGates(
  kv: KVNamespace,
  siglaEnv: string | undefined,
): Promise<ReleaseGates> {
  let raw: unknown;
  try {
    raw = await kv.get(BOT_CONFIG_KEYS.connectors, "json");
    lastConnectorsConfig.set(kv, { raw });
  } catch {
    console.error(
      JSON.stringify({ event: "bot_config_read_failed", key: BOT_CONFIG_KEYS.connectors }),
    );
    const last = lastConnectorsConfig.get(kv);
    if (last === undefined) return ALL_CLOSED;
    raw = last.raw;
  }
  return releaseGatesOf(raw, {
    honorAllowlist: siglaEnv === "staging" || siglaEnv === "local",
  });
}

/**
 * connector 内容留存天数与每日调用上限（SIGLA-2398，ADR-0299 §2 / ADR-0298 §2）：KV `connectors.contentTtlDays`（只许调短）/
 * `dailyCallsPerOwner`（缺省 2000）/ `dailyCallsPerOwnerByConnector`。读失败 / 缺键 / 形状不对用缺省。
 */
export async function readConnectorRetentionConfig(
  kv: KVNamespace,
): Promise<ConnectorRetentionConfig> {
  return connectorRetentionConfigOf(await readJson(kv, BOT_CONFIG_KEYS.connectors));
}

/**
 * 自有写自动执行的上限（SIGLA-2395）：KV `connectors.autoOwnWritesPerDay` / `taintedAutoOwnWritesPerRun`，读失败 / 缺键 / 形状不对
 * 用缺省 100 / 10。
 */
export async function readAutoOwnWriteLimits(kv: KVNamespace): Promise<AutoOwnWriteLimits> {
  return autoOwnWriteLimitsOf(await readJson(kv, BOT_CONFIG_KEYS.connectors));
}

/** 云电脑起机上限（毫秒）：KV `computer.bootTimeoutSec`，读失败 / 缺键 / 形状不对用代码内缺省 60 s（ADR-0257 §7）。 */
export async function readComputerBootTimeoutMs(kv: KVNamespace): Promise<number> {
  return computerBootTimeoutMsOf(await readJson(kv, BOT_CONFIG_KEYS.computer));
}

/** 云电脑空闲入待机阈值（毫秒）：KV `computer.idleStandbySec`，读失败 / 缺键 / 形状不对用缺省 5 min（ADR-0254 §3）。 */
export async function readComputerIdleStandbyMs(kv: KVNamespace): Promise<number> {
  return computerIdleStandbyMsOf(await readJson(kv, BOT_CONFIG_KEYS.computer));
}

/** 所有者同时在跑的 `computer__*` 调用上限：KV `computer.maxConcurrent`，读失败 / 缺键 / 形状不对用缺省 4（ADR-0254 §5）。 */
export async function readComputerMaxConcurrent(kv: KVNamespace): Promise<number> {
  return computerMaxConcurrentOf(await readJson(kv, BOT_CONFIG_KEYS.computer));
}

/** `hl__place_orders` 一批至多几笔：KV `computer.placeOrdersMax`，读失败 / 缺键 / 形状不对用缺省 10（ADR-0260 §3）。 */
export async function readPlaceOrdersMax(kv: KVNamespace): Promise<number> {
  return placeOrdersMaxOf(await readJson(kv, BOT_CONFIG_KEYS.computer));
}

/**
 * 云电脑产物上限（ADR-0257 §8）：KV `computer.artifactMaxMb` / `artifactsPerRun`，读失败 / 缺键 / 形状不对用缺省 25 MB / 10。
 * `BotOwner` 每次导出现读（改值不发版、≤ 60 s 生效）。
 */
export async function readComputerArtifactLimits(kv: KVNamespace): Promise<ComputerArtifactLimits> {
  return computerArtifactLimitsOf(await readJson(kv, BOT_CONFIG_KEYS.computer));
}

/** 云电脑日预算（美元十进制串）：KV `computer.dailyBudgetUsd`，读失败 / 缺键 / 非法用缺省 30（ADR-0255 §8）。 */
export async function readComputerDailyBudgetUsd(kv: KVNamespace): Promise<string> {
  return computerDailyBudgetUsdOf(await readJson(kv, BOT_CONFIG_KEYS.computer));
}

/**
 * 单个所有者 `BotOwner` DO 存储告警线（字节，ADR-0258 §6）：KV `computer.ownerStorageWarnMb`，读失败 / 缺键 / 非法用缺省
 * 2 GB。超线只告警，不拦截（调用方只写结构化日志）。
 */
export async function readComputerOwnerStorageWarnBytes(kv: KVNamespace): Promise<number> {
  return computerOwnerStorageWarnBytesOf(await readJson(kv, BOT_CONFIG_KEYS.computer));
}

/**
 * 所有者 DO 存储硬上限（字节，ADR-0328 §4）：KV `ownerStorage.hardCapMb`，须「告警线 < 硬上限 ≤ 8 GB」，读失败 / 缺键 / 不过校验用缺省
 * 6 GB。越线拒新增写入型工作（判定见 `BotOwner.storageFull`）。
 */
export async function readOwnerStorageHardCapBytes(kv: KVNamespace): Promise<number> {
  const [warn, raw] = await Promise.all([
    readComputerOwnerStorageWarnBytes(kv),
    readJson(kv, BOT_CONFIG_KEYS.ownerStorage),
  ]);
  return ownerStorageHardCapBytesOf(raw, warn);
}

/**
 * 云电脑熔断（KV `computerCircuit`，聚合 cron 写 / 运营可手写，ADR-0255 §8）：读失败 / 形状不对 fail-closed（不起新机）；
 * 缺键 = cron 还没判过，放行。
 */
export async function readComputerCircuit(kv: KVNamespace): Promise<CircuitState> {
  return computerCircuitOf(await readJson(kv, BOT_CONFIG_KEYS.computerCircuit));
}

/**
 * 云电脑出网策略（ADR-0256 §1–§3、§7，SIGLA-2198）：KV `computer.egress` 覆盖代码缺省。和别的键不同，这里读失败不能当缺键：
 * KV 抛错 / JSON 坏 / 形状不对 → null，出网 Worker 全拒（fail-closed）；缺键才用缺省。
 */
export async function readComputerEgressPolicy(
  kv: KVNamespace,
): Promise<ComputerEgressPolicy | null> {
  try {
    return computerEgressPolicyOf({
      ok: true,
      value: await kv.get(BOT_CONFIG_KEYS.computer, "json"),
    });
  } catch {
    console.error(
      JSON.stringify({ event: "bot_config_read_failed", key: BOT_CONFIG_KEYS.computer }),
    );
    return computerEgressPolicyOf({ ok: false });
  }
}

/** 每所有者每 UTC 日的检索（含抓取）上限：KV `quota.searchPerDay`，读失败 / 缺键用代码内缺省 30（SIGLA-1648 §3）。 */
export async function readSearchPerDay(kv: KVNamespace): Promise<number> {
  return searchPerDayOf(await readJson(kv, BOT_CONFIG_KEYS.quota));
}

/** 每 Run 的 `tool_search` 次数上限：KV `quota.toolSearchPerRun`，读失败 / 缺键用代码内缺省 5（ADR-0294 §5）。 */
export async function readToolSearchPerRun(kv: KVNamespace): Promise<number> {
  return toolSearchPerRunOf(await readJson(kv, BOT_CONFIG_KEYS.quota));
}

/** 每 Run 的 `read_skill` 次数上限：KV `quota.readSkillPerRun`，读失败 / 缺键用代码内缺省 6（ADR-0307 §4.2）。 */
export async function readReadSkillPerRun(kv: KVNamespace): Promise<number> {
  return readSkillPerRunOf(await readJson(kv, BOT_CONFIG_KEYS.quota));
}

/** 每所有者开着的 Routine 上限：KV `quota.maxActiveRoutines`，读失败 / 缺键用代码内缺省 20（SIGLA-1648 §3）。 */
export async function readMaxActiveRoutines(kv: KVNamespace): Promise<number> {
  return maxActiveRoutinesOf(await readJson(kv, BOT_CONFIG_KEYS.quota));
}

/** 推送配额：KV `quota.pushPerDay` / `quota.cooldownMin`，读失败 / 缺键用代码内缺省 30 条 / 60 分钟（SIGLA-1663）。 */
export async function readPushQuota(kv: KVNamespace): Promise<PushQuota> {
  return pushQuotaOf(await readJson(kv, BOT_CONFIG_KEYS.quota));
}

/** HL 红线阈值：KV `hlRedline`（每 colo 预算 / 比例），读失败 / 缺键用代码内缺省（SIGLA-1665）。 */
export async function readHlRedline(kv: KVNamespace): Promise<HlRedlineConfig> {
  return hlRedlineOf(await readJson(kv, BOT_CONFIG_KEYS.hlRedline));
}

/**
 * `free` 档每日额度的运营覆盖（micro-USD）：KV `hosted.dailyAllowanceMicroUsd`；读失败 / 缺键 → null，按权益快照 / 代码缺省
 *（ADR-0239 §6，SIGLA-1950）。
 */
export async function readFreeDailyAllowanceOverrideMicroUsd(
  kv: KVNamespace,
): Promise<string | null> {
  return dailyAllowanceOverrideMicroUsdOf(await readJson(kv, BOT_CONFIG_KEYS.hosted));
}

/** 起步额度金额覆盖（micro-USD）：KV `hosted.starterAllowanceMicroUsd`；读失败 / 缺键 → null，用 billing 缺省（SIGLA-1947）。 */
export async function readStarterAllowanceMicroUsd(kv: KVNamespace): Promise<string | null> {
  return starterAllowanceMicroUsdOf(await readJson(kv, BOT_CONFIG_KEYS.hosted));
}

/** Routine 日内上限占比（0–100）：KV `hosted.routineSharePercent`，读失败 / 缺键 / 非法用缺省 50（SIGLA-1949）。 */
export async function readRoutineSharePercent(kv: KVNamespace): Promise<string> {
  return routineSharePercentOf(await readJson(kv, BOT_CONFIG_KEYS.hosted));
}

/** 托管用途路由：KV `hostedModels` 逐用途覆盖，读失败 / 非法 fail-closed 用代码缺省（ADR-0239 §2）。 */
export async function readHostedRoutes(kv: KVNamespace): Promise<HostedRoutes> {
  return hostedRoutesOf(await readJson(kv, BOT_CONFIG_KEYS.hostedModels));
}

/**
 * 托管熔断（KV `hostedCircuit`，聚合 cron 写，ADR-0239 §8 / SIGLA-1951）：读失败 / 形状不对 fail-closed（同全局暂停）；
 * 缺键 = cron 还没判过，放行。
 */
export async function readHostedCircuit(kv: KVNamespace): Promise<CircuitState> {
  return hostedCircuitOf(await readJson(kv, BOT_CONFIG_KEYS.hostedCircuit));
}

/** 平台日预算（美元十进制串）：KV `hosted.dailyBudgetUsd`，读失败 / 缺键 / 非法用缺省 30（SIGLA-1951）。 */
export async function readHostedDailyBudgetUsd(kv: KVNamespace): Promise<string> {
  return hostedDailyBudgetUsdOf(await readJson(kv, BOT_CONFIG_KEYS.hosted));
}

/** provider 预付余额告警阈值（币种 → 十进制串）：KV `hosted.providerBalanceAlert`，缺省 CNY 700 / USD 100（SIGLA-2119）。 */
export async function readProviderBalanceAlert(kv: KVNamespace): Promise<Record<string, string>> {
  return { ...providerBalanceAlertOf(await readJson(kv, BOT_CONFIG_KEYS.hosted)) };
}

/** staging nightly eval 单次花费上限（美元十进制串）：KV `nightlyEval.budgetUsd` 只能往下调，最大 / 缺省 $2（SIGLA-2017）。 */
export async function readNightlyEvalBudgetUsd(kv: KVNamespace): Promise<string> {
  return nightlyEvalBudgetUsdOf(await readJson(kv, BOT_CONFIG_KEYS.nightlyEval));
}

/**
 * 上下文阈值（ADR-0242 §6，SIGLA-2006）：KV `contextBudget` 两档各自校验，读失败 / 缺键 / 不满足 `尾部 + 基线 < 软阈值 < 硬上限` 回退
 * 代码缺省（托管 64K / 80K / 16K，BYOK 100K / 128K / 20K）。软触发与硬上限的判定归压缩编排（SIGLA-2010）。
 */
export async function readContextThresholds(kv: KVNamespace): Promise<ContextThresholdsConfig> {
  return contextThresholdsOf(await readJson(kv, BOT_CONFIG_KEYS.contextBudget));
}

/**
 * 桌面节点运维开关（KV `desktop`，SIGLA-2245，规格 §11）：读失败 / 形状不对 fail-closed（急停、四类全停、拒绝一切版本）；
 * 缺键放行。每次现读，≤ 60 s 生效。
 */
export async function readDesktopConfig(kv: KVNamespace): Promise<DesktopConfig> {
  return desktopConfigOf(await readJson(kv, BOT_CONFIG_KEYS.desktop));
}

async function readJson(kv: KVNamespace, key: string): Promise<unknown> {
  try {
    return await kv.get(key, "json");
  } catch {
    console.error(JSON.stringify({ event: "bot_config_read_failed", key }));
    return undefined;
  }
}

/**
 * Routine 入站 webhook 的 DO 内限额（SIGLA-2444，ADR-0305 §7）：KV `webhook.dailyAcceptedPerRoutine` / `webhook.queueDepth`，读失败 / 缺键 /
 * 形状不对用缺省 200 / 5。每封来件现读（改值不发版、≤ 60 s 生效）。
 */
export async function readWebhookLimits(kv: KVNamespace): Promise<WebhookLimits> {
  return webhookLimitsOf(await readJson(kv, BOT_CONFIG_KEYS.webhook));
}

/** Channel 入站限额（SIGLA-2473）：KV `channel`，读失败 / 缺键 / 形状不对用缺省（每 Telegram 身份每分钟 10 条）。 */
export async function readChannelLimits(kv: KVNamespace): Promise<ChannelLimits> {
  return channelLimitsOf(await readJson(kv, BOT_CONFIG_KEYS.channel));
}
