import {
  CompactionSummaryService,
  microUsdToUsd,
  OwnerLifecycleService,
  PlatformAllowanceService,
  ProfileService,
  PushService,
} from "@sigla/bot/server";
import { connectorGrantsOf } from "@sigla/connectors/server";
import { computerEntitled, computerRunSecondsTotal } from "@sigla/execution-target/server";
import {
  hostedEntitlementOf,
  ModelAccessService,
  modelAdmission,
  ModelCredentialService,
} from "@sigla/model-access/server";
import {
  ConditionCheckService,
  RoutineService,
  WebhookIntakeService,
  webhookRunOutcomeOf,
} from "@sigla/routines/server";
import { newUlid } from "@sigla/shared-kernel/server";
import { SkillService } from "@sigla/skills/server";
import { createHyperliquidReaders } from "@sigla/trade-execution/server";

import {
  readCustomEndpointsEnabled,
  readFreeDailyAllowanceOverrideMicroUsd,
  readHostedCircuit,
  readHostedRoutes,
  readPushQuota,
  readRoutineSharePercent,
  readStarterAllowanceMicroUsd,
} from "../../platform/botConfig";
import { createBotInfoClient } from "../../platform/hlInfo";
import { providerTransport, readHostedEndpoint, readKekRing } from "../../platform/modelCredential";
import { serverRpc } from "../../platform/rpcClients";
import { isOfficialConnector } from "../botConnections";
import { compactionModelsOf } from "../compactionModels";
import { OWNER_TEMPLATES } from "../ownerTemplates";
import { recordPushOutcome } from "../pushes";
import { mainDexPerpCoins } from "../routineHost";
import { TemplateInstantiationService } from "../templateInstantiation";
import type { OwnerKernel } from "./OwnerKernel";

/** 开库后才能起的各 context 用例服务（要 `db`）：推送、模型接入与额度、压缩摘要、画像、skill、Routine、模板、生命周期。 */
export function wireServices(k: OwnerKernel): void {
  const { env, db } = k;
  k.pushes = new PushService({
    db,
    routines: {
      lastPushedAt: (routineId) => db.routines.get(routineId)?.lastPushedAt,
      markPushed: (routineId) => db.routines.markPushed(routineId),
      webhookRunOutcome: webhookRunOutcomeOf,
    },
    quota: () => readPushQuota(env.BOT_CONFIG),
    enqueue: (intent) => k.pushOutbox.enqueue(intent),
    now: () => new Date(),
    ownerId: () => k.ownerId(),
  });
  k.credentials = new ModelCredentialService({
    db,
    keks: () => readKekRing(env),
    transport: providerTransport(env),
    onStatusChanged: (credential) => k.account.credentialStatusChanged(credential),
    customEndpointsEnabled: () => readCustomEndpointsEnabled(env.BOT_CONFIG),
  });
  k.allowance = new PlatformAllowanceService({
    db,
    mode: () => db.modelAccess.mode(),
    // 准入判据与权益解读归 model-access（ADR-0327 规则二）；BYOK 看这一槽引用的凭证
    admission: {
      byok: (slot) =>
        modelAdmission({ mode: "byok", credential: db.modelCredential.forSlot(slot) }, "submit"),
      hosted: (facts) => modelAdmission({ mode: "hosted", ...facts }, "submit"),
      entitlementOf: hostedEntitlementOf,
    },
    // 云电脑运行秒账归 execution-target（ADR-0255）：没有云电脑权益的所有者视图不出这一项
    computerUsage: {
      runSecondsOn: (day, snapshot, now) =>
        computerEntitled(snapshot, now)
          ? computerRunSecondsTotal(db.computerSettlements.runSecondsOn(day))
          : null,
      deleteBefore: (day) => db.computerSettlements.deleteBefore(day),
    },
    hosted: {
      freeDailyAllowanceOverrideMicroUsd: () =>
        readFreeDailyAllowanceOverrideMicroUsd(env.BOT_CONFIG),
      routineSharePercent: () => readRoutineSharePercent(env.BOT_CONFIG),
      circuit: () => readHostedCircuit(env.BOT_CONFIG),
    },
    // 起步额度（ADR-0239 §7）：发放记录在 BILLING_DB，经 server RPC 领；金额覆盖读 KV，换算成 USD 交给 billing 校验。
    starter: {
      claim: async (requestId) => {
        const microUsd = await readStarterAllowanceMicroUsd(env.BOT_CONFIG);
        return serverRpc(env).claimStarterAllowance(
          k.ownerId(),
          requestId,
          microUsd === null ? null : microUsdToUsd(microUsd),
        );
      },
      claimDepositBonus: (requestId) =>
        serverRpc(env).claimStarterDepositBonus(k.ownerId(), requestId),
    },
    newId: newUlid,
    now: () => new Date(),
  });
  k.modelAccess = new ModelAccessService({
    db,
    credentials: () => k.credentials,
    allowance: k.allowance,
    hosted: {
      routes: () => readHostedRoutes(env.BOT_CONFIG),
      recordSpend: (spend) => k.metrics.hostedSpend(spend),
      endpoint: (provider) => readHostedEndpoint(env, provider),
    },
  });
  k.compactionSummaries = new CompactionSummaryService({
    db,
    models: () => compactionModelsOf(() => k.modelAccess),
    gate: () => k.allowance,
    ownerId: () => k.ownerId(),
    onFinished: (outcome) => k.metrics.compaction(outcome),
  });
  k.profile = new ProfileService(db);
  k.skills = new SkillService({
    skills: () => db.skills,
    // 需要的连接只认授予（ADR-0307 §6.1）：断开的连接不算；发布闸与模型限制不参与门控
    grants: (botId) => connectorGrantsOf(db.connections.list(), db.connections.grantsForBot(botId)),
    isOfficialConnector,
    stateEvents: (limit) => db.audit.listOwnerEventsByStage(["skill_state_changed"], limit),
    // bot 自写的 Run 内频率与 24 h 窗口（ADR-0307 §8）：判定在 SkillService，这里只给仓储与时钟
    now: () => new Date(),
    runs: () => db.runs,
    approvals: () => db.approvals,
    // 平台自动停用（加载时扫描命中 / §7.6 不变量 1，SIGLA-2486）：所有者级推送，fire-and-forget
    notifyAutoDisabled: (skillId, reason) => {
      void k.pushes
        .skillAutoDisabledNotice(skillId, reason, new Date().toISOString())
        .catch(() => "failed" as const)
        .then((outcome) => {
          recordPushOutcome(k.metrics, outcome, "skill_auto_disabled", k.ownerId());
        });
    },
  });
  k.checks = new ConditionCheckService({
    db,
    host: k.routineHost,
    connectors: k.routineConnectors,
    ticks: k.scheduler.ticks,
    now: () => new Date(),
    newRunId: () => crypto.randomUUID(),
    ownerId: () => k.ownerId(),
  });
  k.routines = new RoutineService({
    db,
    host: k.routineHost,
    connectors: k.routineConnectors,
    // Routine 的交易授权住交易执行环境（SIG-91，ADR-0320 §7）：bot 只读现值（视图 / 引用约束）、在 Routine 删除 / 改 webhook 时撤销。
    tradeGrants: k.execution.routineTradeGrants(),
    // 列表 / 详情 / 写回执现算 blocker（SIGLA-1671），与到点执行同源
    activation: (slot) => k.routineRuns.activation(slot),
    alarms: k.scheduler.alarms,
    conditions: {
      syncTicks: () => k.checks.syncTicks(),
      perpCoins: async () =>
        // 条件检查迁移前仍读 mainnet（与 `checkTick` 同网）；主 DEX 规则归 perps。
        mainDexPerpCoins(
          (
            await createHyperliquidReaders(
              createBotInfoClient(await k.hlMeter(), "mainnet"),
            ).assetCtxs()
          ).keys(),
        ),
    },
    now: () => new Date(),
    newRunId: () => crypto.randomUUID(),
    // 「允许使用你的电脑」（SIGLA-2259）：绑定的那台须存在且开着开关；绑定的电脑被移除后字段保留原 id。
    desktopNodes: () => k.desktopNodes.view().nodes,
    // connector 条件引用的连接（ADR-0297 §6）：connector 被发布闸关掉同「不生效」；现读 KV，冷 DO 安全（SIG-21）
    closedConnectors: () => k.connectors.closedConnectors(),
    // 模板常量归核心；实例化里 Routine 那一半（触发器 / 文案）由 routines 用它落库
    templates: OWNER_TEMPLATES,
  });
  k.templates = new TemplateInstantiationService({
    db,
    routines: k.routines,
    // 模板「可看不可启用」只看所有者自己的接入（凭证 / 额度）；托管熔断只让 Routine 不生效，不挡启用（SIGLA-1951）
    accessRejection: async () => (await k.allowance.ownerRejection("chat"))?.reason ?? null,
  });
  k.webhooks = new WebhookIntakeService({
    db,
    host: k.routineHost,
    now: () => new Date(),
    newRunId: () => crypto.randomUUID(),
  });
  k.owners = new OwnerLifecycleService({
    db,
    now: () => new Date(),
    ports: {
      disarmRoutines: () => k.routines.disarmAll(),
      enabledRoutineCount: () => db.routines.countEnabled(),
      rearmRoutines: () => k.routines.rearmAll(),
      armTick: (at) => k.scheduler.lifecycle.arm(at),
      activeBotSubscriptions: () => serverRpc(env).activeBotPushSubscriptions(k.ownerId()),
      notice: async (key, occurredAt) => {
        const outcome = await k.pushes.ownerNotice(key, occurredAt);
        recordPushOutcome(k.metrics, outcome, key, k.ownerId());
        return outcome;
      },
      purge: () => k.purger.purge(),
    },
  });
}
