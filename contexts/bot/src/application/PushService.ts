import { ZodError } from "zod";

import {
  DESKTOP_APPROVER_PUSH_MAX,
  PUSH_LIVE_DEPLOYMENTS_MAX,
  type BotPushIntent,
  type BotPushTemplate,
  type CredentialNoticeTemplate,
  type PushConditionEvent,
  type PushThreadTarget,
  type RoutineApprovalPushReason,
  type WebhookRunOutcome,
} from "@sigla/notifications/contract";

import {
  approvalPushIntentId,
  inPushCooldown,
  OWNER_NOTICE_TTL_MS,
  ownerNoticeIntentId,
  pushQuotaRemaining,
  ROUTINE_PUSH_TTL_MS,
  runPushIntentId,
  utcDay,
} from "../domain/calculators/pushPolicy";
import type { Approval } from "../domain/entities/approval";
import type { Run } from "../domain/entities/run";
import type { PushQuota } from "../domain/value-objects/botConfig";
import type { CoreRepositories } from "../infrastructure/sqlite/coreRepositories";

// 推送投递判定（SIGLA-1663）：所有者 DO 判冷却与每日配额，通过才把 `BotPushIntent` 入 DO 的事务 outbox（SIG-131，ADR-0330 §3：
// 计配额与入表在同一同步段里同成同败），由所有者 DO 的 outbox schedule 投进推送车道；server 按 intentId 去重、渲染模板、逐台设备发。
// 拦下的命中照样已落线程（Run 先于推送提交）——推送只是线程消息的一次投递。
//
// 🔒 意图里只有模板键 + 事件类型 + 币种 + 不透明 ID + 个数（续期提醒的实盘部署数，SIGLA-2152）：模型文本、金额、价格、方向、
// 地址一律不进（契约 strictObject 守）。

/** 只有键、不带内容的所有者级系统通知。 */
export type PlainOwnerNoticeKey = Exclude<
  OwnerNoticeKey,
  CredentialNoticeTemplate["key"] | "delegation_expiring" | "channel_started"
>;

/** 所有者级系统通知：不计每日配额（SIGLA-1625「关键通知总能到」）。 */
export type OwnerNoticeKey =
  | "credential_invalid"
  | "credential_out_of_credit"
  | "owner_dormant"
  | "purge_notice"
  | "owner_storage_full"
  | "delegation_expiring"
  | "routine_allowance_paused"
  | "channel_started";

export type RoutinePushOutcome =
  /** 已投递，Routine 进入冷却。 */
  | "pushed"
  /** bot 静音通知（SIGLA-1679）：只落线程，不计配额、不进冷却。 */
  | "muted"
  /** 同 Routine 冷却期内：只落线程。 */
  | "cooldown"
  /** 今天刚达上限：本条不投，改投一条「今日推送已达上限」收尾推送（每日只此一次）。 */
  | "quota_exhausted"
  /** 今天早已达上限、收尾推送也发过：只落线程。 */
  | "quota_exceeded"
  /** 命中 Run 不在 / bot 已删（竞态）：无可定位的消息。 */
  | "no_target"
  /** 意图入 outbox 失败（已计入配额，不重试——线程里有据可查）。入表成功后的 Queue 失败由 outbox 退避重投，不在这里。 */
  | "send_failed"
  /** webhook Run 中途转了审批（SIGLA-2446）：审批推送当场已叫过人，结局不再推。 */
  | "approval_pushed";

export type OwnerNoticeOutcome = "pushed" | "skipped" | "send_failed";
/** 动作确认推送：这台电脑没有审批手机 = `no_target`（不投给别的手机，SIGLA-2261）。 */
export type DesktopConfirmationPushOutcome = "pushed" | "no_target" | "send_failed";

export interface PushQuotaView {
  readonly day: string;
  readonly perDay: number;
  readonly used: number;
  readonly remaining: number;
}

/** 一次条件命中里推送要的部分（命中形状归 routines，锁屏只见事件类型 + 币种）。 */
export interface RoutineHitHeadline {
  readonly kind: PushConditionEvent;
  readonly coin: string | null;
}

/** 推送冷却要的 Routine 事实（routines 的 `Routine` 结构化满足）。 */
export interface RoutinePushTarget {
  readonly routineId: string;
  readonly lastPushedAt: string | null;
}

/** webhook 唤起的 Run 的结局判据要读的账（routines `webhookRunOutcomeOf` 的入参）。 */
export interface WebhookRunLedgerFacts {
  readonly runStatus: Run["status"];
  readonly approvals: readonly Approval[];
  readonly venueWriteCalls: number;
}

/**
 * Routine 推送冷却账与 webhook 结局判据（ADR-0327 规则二：Routine 的表与规则归 routines，组合根注入）。冷却按库里现值判。
 */
export interface RoutinePushPorts {
  /** 库里这条 Routine 上次推送时刻；Routine 已不在（竞态）→ undefined。 */
  lastPushedAt(routineId: string): string | null | undefined;
  markPushed(routineId: string): void;
  /** routines 的 `webhookRunOutcomeOf`：中途转过人审 → `approval`（不推）。 */
  webhookRunOutcome(ledger: WebhookRunLedgerFacts): WebhookRunOutcome | "approval";
}

export interface PushServiceDeps {
  readonly db: CoreRepositories;
  readonly routines: RoutinePushPorts;
  /** KV `quota.pushPerDay` / `quota.cooldownMin`（读失败用缺省 30 条 / 60 分钟）。 */
  readonly quota: () => Promise<PushQuota>;
  /**
   * 🔒 同步入所有者 DO 的推送 outbox（apps/bot 装配）；投出由 DO 的 outbox schedule 负责。入表时按 topic schema 校验——
   * 本服务不再另校验一遍，形状不合由它抛 ZodError。
   */
  readonly enqueue: (intent: BotPushIntent) => void;
  readonly now: () => Date;
  readonly ownerId: () => string;
}

export class PushService {
  private readonly deps: PushServiceDeps;

  constructor(deps: PushServiceDeps) {
    this.deps = deps;
  }

  /**
   * 条件 Routine 命中、Run 已提交之后调：静音 → 冷却 → 配额（判定与计数是同一条 upsert）→ 投递。锁屏只见 bot 名 + 首个
   * 命中的事件类型 + 币种；点开定位到这次 Run 的输入消息（命中卡），解读紧随其后。
   */
  async routineHit(
    routine: RoutinePushTarget,
    run: Run,
    hits: readonly RoutineHitHeadline[],
  ): Promise<RoutinePushOutcome> {
    const [hit] = hits;
    if (hit === undefined) return "no_target";
    return this.threadPush(routine.routineId, run, {
      template: { key: "routine_hit", event: hit.kind, coin: hit.coin },
      cooldown: true,
      fallbackLastPushedAt: routine.lastPushedAt,
    });
  }

  /**
   * webhook 来件唤起的 Run 收尾（ADR-0305 §8，SIGLA-2446）：按执行账本判结局推一条 `routine_webhook`（venue 写看交易执行环境审批的投影，SIG-88）。中途转了审批 ⇒ 不推（审批推送已叫过
   * 人，同一封来件只叫一次）。`executed` / `not_executed` 不受冷却（动钱或该动没动都要让用户知道），`done` / `failed` 受 Routine 冷却；
   * 都尊重 bot 静音、计每日配额，实际送出才刷新 `lastPushedAt`。点开定位到这次 Run 的输入消息（来件卡）。
   * `isVenueWrite` = 该 tool 是不是 venue 写（tool 注册表在壳里，被闸硬拒的调用没有审批、只能按调用记录认）。
   */
  async routineWebhook(
    run: Run,
    isVenueWrite: (tool: string) => boolean,
  ): Promise<RoutinePushOutcome> {
    const { db } = this.deps;
    if (run.routineId === null || run.delivery === null) return "no_target";
    const approvals = db.approvals.listAllBySourceRun(run.runId);
    const verdict = this.deps.routines.webhookRunOutcome({
      runStatus: run.status,
      approvals,
      venueWriteCalls: db.runs.listToolCalls(run.runId).filter((call) => isVenueWrite(call.tool))
        .length,
    });
    if (verdict === "approval") return "approval_pushed";
    return this.threadPush(run.routineId, run, {
      template: { key: "routine_webhook", outcome: verdict },
      cooldown: webhookOutcomeCoolsDown(verdict),
      fallbackLastPushedAt: null,
    });
  }

  /**
   * Routine 来源的线程推送（命中 / webhook 结局）：静音 → 冷却（按需）→ 配额（判定与计数是同一条 upsert）→ 投递；当日刚达上限改投一条
   * 「今日推送已达上限」收尾推送（每日只此一次）。实际送出才刷新 `lastPushedAt`。
   */
  private async threadPush(
    routineId: string,
    run: Run,
    push: {
      readonly template: BotPushTemplate;
      readonly cooldown: boolean;
      /** Routine 已不在库里（竞态）时冷却按它判。 */
      readonly fallbackLastPushedAt: string | null;
    },
  ): Promise<RoutinePushOutcome> {
    const { db } = this.deps;
    const bot = db.bots.get(run.botId);
    if (bot === null || run.firstMessageId === null) return "no_target";
    if (bot.notificationsMuted) return "muted";
    const now = this.deps.now();
    const quota = await this.deps.quota();
    const target: PushThreadTarget = {
      botId: bot.botId,
      botName: bot.name,
      messageId: run.firstMessageId,
    };
    if (push.cooldown) {
      // 冷却按库里现值判（调用方手里的 Routine 可能是本拍开头读的）。
      const lastPushedAt = this.deps.routines.lastPushedAt(routineId) ?? push.fallbackLastPushedAt;
      if (inPushCooldown(lastPushedAt, now, quota.cooldownMin)) return "cooldown";
    }
    const day = utcDay(now);
    if (db.quota.incrementIfBelow(day, "push", quota.perDay)) {
      const sent = this.send({
        intentId: runPushIntentId(run.runId, 0),
        thread: target,
        template: push.template,
        expiresAt: new Date(now.getTime() + ROUTINE_PUSH_TTL_MS),
      });
      if (!sent) return "send_failed";
      this.deps.routines.markPushed(routineId);
      return "pushed";
    }
    // 计数从上限再往上记一次 = 收尾推送已发的标记（单条 upsert，并发命中也只有一个拿到）。
    if (!db.quota.incrementIfBelow(day, "push", quota.perDay + 1)) return "quota_exceeded";
    const sent = this.send({
      intentId: runPushIntentId(run.runId, 1),
      thread: target,
      template: { key: "push_quota_exhausted" },
      expiresAt: new Date(now.getTime() + ROUTINE_PUSH_TTL_MS),
    });
    return sent ? "quota_exhausted" : "send_failed";
  }

  /**
   * Routine 的下单意图转了人审（SIGLA-1835，ADR-0218 §5 inbox 兜底）：确认卡已在该 Run 的线程消息上，这条推送把人叫回来。计每日
   * 配额、尊重 bot 静音，但不走 Routine 冷却——同一 Run 刚推过命中，审批照样要到（30 min 就过期）。幂等键按审批派生。
   */
  async routineApproval(
    approval: Pick<Approval, "id" | "botId" | "sourceRunId" | "deadline">,
    reason: RoutineApprovalPushReason,
  ): Promise<RoutinePushOutcome> {
    const { db } = this.deps;
    const bot = approval.botId === null ? null : db.bots.get(approval.botId);
    const run = approval.sourceRunId === null ? null : db.runs.get(approval.sourceRunId);
    if (bot === null || run === null || run.firstMessageId === null) return "no_target";
    if (bot.notificationsMuted) return "muted";
    const quota = await this.deps.quota();
    if (!db.quota.incrementIfBelow(utcDay(this.deps.now()), "push", quota.perDay))
      return "quota_exceeded";
    const sent = this.send({
      intentId: approvalPushIntentId(approval.id),
      thread: { botId: bot.botId, botName: bot.name, messageId: run.firstMessageId },
      template: { key: "routine_approval", reason },
      // 推到时审批已过期就没意义了：有效期 = 审批剩余时长
      expiresAt: new Date(approval.deadline),
    });
    return sent ? "pushed" : "send_failed";
  }

  /**
   * Telegram 发起的那一轮建了资金写的审批（ADR-0306 §7 推到手机，SIGLA-2471）：确认卡在该 Run 的线程消息上，这条推送把人叫到手机。所有者
   * 正在 Telegram 里等这一步（同步确认，同桌面动作确认）：不计每日配额、不看 bot 静音。幂等键按审批派生，有效期 = 审批剩余时长。
   */
  channelApproval(approval: Approval): Promise<"pushed" | "no_target" | "send_failed"> {
    const { db } = this.deps;
    const bot = approval.botId === null ? null : db.bots.get(approval.botId);
    const run = approval.sourceRunId === null ? null : db.runs.get(approval.sourceRunId);
    if (bot === null || run === null || run.firstMessageId === null)
      return Promise.resolve("no_target");
    const sent = this.send({
      intentId: approvalPushIntentId(approval.id),
      thread: { botId: bot.botId, botName: bot.name, messageId: run.firstMessageId },
      template: { key: "channel_approval" },
      expiresAt: new Date(approval.deadline),
    });
    return Promise.resolve(sent ? "pushed" : "send_failed");
  }

  /**
   * 桌面节点动作确认推到审批手机（规格 §4.2，SIGLA-2253）：用户正在等的同步确认，不计每日配额、不看 bot 静音（同所有者级通知
   * 「关键通知总能到」）。有效期 = 确认剩余时长；幂等键按 `requestId`。只投这台电脑的审批手机（SIGLA-2261）：带上它们的会话，
   * server 按设备定向投递；没有审批手机就不推。
   */
  desktopConfirmation(input: {
    readonly requestId: string;
    readonly expiresAt: string;
    readonly approverSessions: readonly string[];
  }): Promise<DesktopConfirmationPushOutcome> {
    const sessions = [...new Set(input.approverSessions)].slice(0, DESKTOP_APPROVER_PUSH_MAX);
    if (sessions.length === 0) return Promise.resolve("no_target");
    const sent = this.send({
      intentId: `desktop_confirmation:${input.requestId}`,
      thread: null,
      template: {
        key: "desktop_confirmation",
        requestId: input.requestId,
        sessions,
      },
      expiresAt: new Date(input.expiresAt),
    });
    return Promise.resolve(sent ? "pushed" : "send_failed");
  }

  /**
   * 后台命令结束、bot 已被唤起（ADR-0277 §6，SIGLA-2256）：按正常推送规则——计每日配额、尊重 bot 静音，不走 Routine 冷却（每条
   * 后台命令只唤起一次）。点开定位到唤起 Run 的输入消息；幂等键按 Run 派生。
   */
  async desktopCommandFinished(run: Run, state: "exited" | "killed"): Promise<RoutinePushOutcome> {
    const { db } = this.deps;
    const bot = db.bots.get(run.botId);
    if (bot === null || run.firstMessageId === null) return "no_target";
    if (bot.notificationsMuted) return "muted";
    const quota = await this.deps.quota();
    const now = this.deps.now();
    if (!db.quota.incrementIfBelow(utcDay(now), "push", quota.perDay)) return "quota_exceeded";
    const sent = this.send({
      intentId: runPushIntentId(run.runId, 0),
      thread: { botId: bot.botId, botName: bot.name, messageId: run.firstMessageId },
      template: { key: "desktop_command_finished", state },
      expiresAt: new Date(now.getTime() + ROUTINE_PUSH_TTL_MS),
    });
    return sent ? "pushed" : "send_failed";
  }

  /**
   * 外部 Channel 发起的那一轮没送达该 Channel（ADR-0306 §5，SIGLA-2472）：照正常推送规则补一条 App 推送——计每日配额、尊重 bot 静音，
   * 不走 Routine 冷却。点开定位到这轮的回复（没有回复消息时退到输入消息）；幂等键按 Run 派生。
   */
  async channelReplyUndelivered(run: Run, channel: "telegram"): Promise<RoutinePushOutcome> {
    const { db } = this.deps;
    const bot = db.bots.get(run.botId);
    const messageId = run.lastMessageId ?? run.firstMessageId;
    if (bot === null || messageId === null) return "no_target";
    if (bot.notificationsMuted) return "muted";
    const quota = await this.deps.quota();
    const now = this.deps.now();
    if (!db.quota.incrementIfBelow(utcDay(now), "push", quota.perDay)) return "quota_exceeded";
    const sent = this.send({
      intentId: runPushIntentId(run.runId, 0),
      thread: { botId: bot.botId, botName: bot.name, messageId },
      template: { key: "channel_reply_undelivered", channel },
      expiresAt: new Date(now.getTime() + ROUTINE_PUSH_TTL_MS),
    });
    return sent ? "pushed" : "send_failed";
  }

  /**
   * 绑定后外部 Channel 的第一条消息（ADR-0306 §12，SIGLA-2472）：所有者级安全提示，不计配额、所有者非活跃时照投（被盗绑定与是否在用 App
   * 无关）。「每次绑定一条」由调用方占位；幂等键按连接 + 时刻派生。
   */
  channelStartedNotice(
    channel: "telegram",
    connectionId: string,
    occurredAt: string,
  ): Promise<OwnerNoticeOutcome> {
    return this.deliverOwnerNotice(
      { key: "channel_started", channel, connectionId },
      occurredAt,
      false,
      connectionId,
    );
  }

  /**
   * 所有者级系统通知（休眠 / purge 预告 / 委托授权将到期 / Routine 当日额度用完）：不计配额、不挂线程。`occurredAt` = 触发那一刻（派生幂等键）。
   * Routine 额度类在所有者非活跃时不投（停用 / 休眠期间不推送，SIGLA-1624）；休眠 / purge 预告正是给非活跃所有者的。
   */
  ownerNotice(key: PlainOwnerNoticeKey, occurredAt: string): Promise<OwnerNoticeOutcome> {
    return this.deliverOwnerNotice({ key }, occurredAt, key === "routine_allowance_paused");
  }

  /**
   * 委托授权将到期（SIGLA-1829）：`liveDeployments` = 依赖这把 key 的实盘部署数（SIGLA-2152，没有为 null，不带）。所有者非活跃时照投
   *（同 `ownerNotice`：key 到期与是否在用 App 无关）。
   */
  delegationExpiringNotice(
    liveDeployments: number | null,
    occurredAt: string,
  ): Promise<OwnerNoticeOutcome> {
    return this.deliverOwnerNotice(
      liveDeployments === null
        ? { key: "delegation_expiring" }
        : {
            key: "delegation_expiring",
            liveDeployments: Math.min(liveDeployments, PUSH_LIVE_DEPLOYMENTS_MAX),
          },
      occurredAt,
      false,
    );
  }

  /**
   * Routine 撞上待重新授权的连接（SIGLA-2393）：去重由调用方按连接占位（24 h）。所有者非活跃时照投（同委托到期：后台 Routine 在跑，
   * 连接坏了它就一直失败）。
   */
  connectionNeedsReauthNotice(
    connectionId: string,
    connector: string,
    occurredAt: string,
  ): Promise<OwnerNoticeOutcome> {
    return this.deliverOwnerNotice(
      { key: "connection_needs_reauth", connectionId, connector: connector.slice(0, 64) },
      occurredAt,
      false,
      connectionId,
    );
  }

  /**
   * 自加 MCP server 的清单变了（SIGLA-2406，ADR-0293 §4）：去重由调用方按 server 占位（24 h）。所有者非活跃时照投（Routine 在用它，
   * 变了的 tool 一直失败）。
   */
  mcpServerChangedNotice(connectionId: string, occurredAt: string): Promise<OwnerNoticeOutcome> {
    return this.deliverOwnerNotice(
      { key: "mcp_server_changed", connectionId },
      occurredAt,
      false,
      connectionId,
    );
  }

  /**
   * 平台自动停用了一份 skill（SIGLA-2486，ADR-0307 §5.5 / §7.6）：按 skill 拼进幂等键（同一刻多份各投一条）。所有者非活跃时照投（Routine
   * 可能在用它）。
   */
  skillAutoDisabledNotice(
    skillId: string,
    reason: "scan_rejected" | "untrusted_without_catalog_description",
    occurredAt: string,
  ): Promise<OwnerNoticeOutcome> {
    return this.deliverOwnerNotice(
      { key: "skill_auto_disabled", reason },
      occurredAt,
      false,
      skillId,
    );
  }

  /**
   * webhook Routine 当日接受量顶满（ADR-0305 §8，SIGLA-2446）：所有者级安全提示，不计配额、不受 bot 静音影响；所有者非活跃时照投（来件照样
   * 打进来，地址泄露与是否在用 App 无关）。每 Routine 每 UTC 日一次由调用方按「每日首次」标记判；幂等键按 Routine + 日派生。
   */
  webhookDailyLimitNotice(routineId: string): Promise<OwnerNoticeOutcome> {
    return this.deliverOwnerNotice(
      { key: "webhook_daily_limit" },
      `${utcDay(this.deps.now())}T00:00:00.000Z`,
      false,
      routineId,
    );
  }

  /** 凭证失效通知：点名服务商和范围，所有者非活跃时不投。 */
  credentialNotice(
    template: CredentialNoticeTemplate,
    occurredAt: string,
  ): Promise<OwnerNoticeOutcome> {
    return this.deliverOwnerNotice(template, occurredAt, true);
  }

  private deliverOwnerNotice(
    template: BotPushTemplate,
    occurredAt: string,
    activeOnly: boolean,
    /** 同一时刻可能有多条同键通知（不同连接）：拼进幂等键。 */
    discriminator?: string,
  ): Promise<OwnerNoticeOutcome> {
    if (activeOnly && this.deps.db.owner.get()?.status !== "active")
      return Promise.resolve("skipped");
    const now = this.deps.now();
    const sent = this.send({
      intentId: ownerNoticeIntentId(
        discriminator === undefined ? template.key : `${template.key}:${discriminator}`,
        occurredAt,
      ),
      thread: null,
      template,
      expiresAt: new Date(now.getTime() + OWNER_NOTICE_TTL_MS),
    });
    return Promise.resolve(sent ? "pushed" : "send_failed");
  }

  /** Bot 设置页的今日推送配额余量（用量页完整版归 SIGLA-1665 / T15）。 */
  async quotaView(): Promise<PushQuotaView> {
    const quota = await this.deps.quota();
    const day = utcDay(this.deps.now());
    const count = this.deps.db.quota.get(day, "push");
    return {
      day,
      perDay: quota.perDay,
      used: Math.min(count, quota.perDay),
      remaining: pushQuotaRemaining(count, quota),
    };
  }

  /**
   * 组装 + 入 outbox。契约校验只在入表那一处做（outbox topic 的 schema，SIG-52 review #10）：校验不过（ZodError）是代码错误，
   * 照抛（宁可炸）；入表失败只回 false。
   */
  private send(intent: {
    readonly intentId: string;
    readonly thread: PushThreadTarget | null;
    readonly template: BotPushTemplate;
    readonly expiresAt: Date;
  }): boolean {
    const payload: BotPushIntent = {
      v: 1,
      kind: "bot",
      intentId: intent.intentId,
      userId: this.deps.ownerId(),
      thread: intent.thread,
      template: intent.template,
      expiresAt: intent.expiresAt.toISOString(),
    };
    try {
      this.deps.enqueue(payload);
      return true;
    } catch (error) {
      if (error instanceof ZodError) throw error;
      return false;
    }
  }
}

/** 冷却只管不动钱的结局（ADR-0305 §8）：`executed` / `not_executed` 每次都要让用户知道。 */
function webhookOutcomeCoolsDown(outcome: WebhookRunOutcome): boolean {
  return outcome === "done" || outcome === "failed";
}
