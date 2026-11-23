import type { ModelSlot } from "@sigla/agent-tooling";
import type { Run } from "@sigla/bot/server";
import {
  describeRoutineHits,
  describeWebhookDelivery,
  issueRoutineWebhookToken,
  routineWebhookTokenHash,
  type CheckTickOutcome,
  type Routine,
  type RoutineBlocker,
  type RunHit,
  type WebhookAddressResult,
  type WebhookDeliveryAcceptance,
  type WebhookDeliveryRequest,
  type WebhookTestDeliveryResult,
} from "@sigla/routines/server";
import type { Address } from "@sigla/shared-kernel/server";
import { createHyperliquidReaders } from "@sigla/trade-execution/server";

import { readBotAccess, readMaxActiveRoutines, readWebhookLimits } from "../platform/botConfig";
import { createBotInfoClient } from "../platform/hlInfo";
import type { CheckMetricOutcome } from "../platform/metrics";
import { routineWebhookKeyRing, webhookPublicOrigin } from "../platform/routineWebhook";
import { botNeedsNoTraining } from "./botConnections";
import type { OwnerKernel } from "./kernel/OwnerKernel";
import { recordPushOutcome } from "./pushes";
import { bridgeRunRejection } from "./routineAdapters";
import type {
  AlarmParticipant,
  CheckTickPayload,
  RoutineFirePayload,
  WebhookDispatchPayload,
} from "./routineAlarms";
import { createMarketConditionReader } from "./routineHost";

/**
 * Routine 在所有者 DO 里的运行（SIGLA-1660 / 1661 / ADR-0305）：定时到点、条件节拍、webhook 来件派活三条入口都在这里起 Run；生效式里 DO 之外
 * 的那几项（模型接入、所有者状态、全局暂停）现算，没跑的只留痕 / 按原因通知。Routine 的定义与排程在 `RoutineService` / `ConditionCheckService`
 * / `WebhookIntakeService`。
 */
export class RoutineRuns {
  private readonly k: OwnerKernel;
  readonly alarms: AlarmParticipant;

  constructor(k: OwnerKernel) {
    this.k = k;
    this.alarms = {
      callbacks: {
        fireRoutine: (payload) => this.fire(payload),
        checkTick: (payload) => this.checkTick(payload),
        dispatchWebhookDelivery: (payload) => this.dispatchWebhookDelivery(payload),
      },
    };
  }

  async limits() {
    return { maxActive: await readMaxActiveRoutines(this.k.env.BOT_CONFIG) };
  }

  /** Routine 生效式里 DO 之外 / 会变的那几项（定时与条件同一份）：模型接入现算，全局暂停读 KV（fail-closed）。 */
  async activation(slot: ModelSlot) {
    const { k } = this;
    return {
      modelAccess: await k.allowance.routineAccess(slot),
      ownerStatus: k.db.owner.get()?.status ?? "dormant",
      access: await readBotAccess(k.env.BOT_CONFIG),
    };
  }

  /** 「生成地址」（SIGLA-2439，ADR-0305 §3）：签发 = 轮换；完整 URL 只在这次回执里。`unavailable` = 本环境没配 hooks origin / MAC key 环。 */
  async generateWebhookAddress(
    ownerId: string,
    botId: string,
    routineId: string,
  ): Promise<WebhookAddressResult | "unavailable"> {
    const ring = await routineWebhookKeyRing(this.k.env);
    const origin = webhookPublicOrigin(this.k.env);
    if (ring === null || origin === null) return "unavailable";
    return this.k.webhooks.generateWebhookAddress(botId, routineId, async () => {
      const token = await issueRoutineWebhookToken(ring, ownerId);
      return {
        url: `${origin}${token.path}`,
        hash: await routineWebhookTokenHash(token.raw),
        keyVersion: ring.current,
        last4: token.raw.slice(-4),
      };
    });
  }

  /** hooks 入口的一次 DO RPC（ADR-0305 §2「3 秒预算」）：查令牌哈希、判生效、写来件、分配 `runId`，挂一个立即到点的派活 schedule 后返回。 */
  async acceptWebhookDelivery(request: WebhookDeliveryRequest): Promise<WebhookDeliveryAcceptance> {
    const outcome = await this.k.webhooks.acceptWebhookDelivery(
      request,
      (slot) => this.activation(slot),
      await readWebhookLimits(this.k.env.BOT_CONFIG),
    );
    await this.afterWebhookIntake(outcome);
    return outcome;
  }

  /** 「发一条测试来件」（SIGLA-2441，ADR-0305 §11），不经公网入口。 */
  async sendTestWebhookDelivery(
    botId: string,
    routineId: string,
  ): Promise<WebhookTestDeliveryResult> {
    const outcome = await this.k.webhooks.sendTestWebhookDelivery(
      botId,
      routineId,
      (slot) => this.activation(slot),
      await readWebhookLimits(this.k.env.BOT_CONFIG),
    );
    await this.afterWebhookIntake(outcome);
    return outcome;
  }

  /** 同 `dispatchNextWebhookDelivery`，给同步上下文（Run 收尾回调）用：失败只留痕，下一封来件 / 收尾会再问。 */
  armNextWebhookDispatch(routineId: string): void {
    void this.dispatchNextWebhookDelivery(routineId).catch(() => {
      console.error(
        JSON.stringify({ event: "routine_webhook_dispatch_arm_failed", user_id: this.k.ownerId() }),
      );
    });
  }

  /** webhook Run 收尾的结局推送：venue 写按 tool 注册表认（被闸硬拒的调用没有审批，只有调用记录）。 */
  async pushWebhookOutcome(run: Run): Promise<void> {
    const { k } = this;
    const registry = k.connectors.registry();
    const outcome = await k.pushes
      .routineWebhook(run, (tool) => registry.approvalKind(tool) === "venue_write")
      .catch(() => "failed" as const);
    recordPushOutcome(k.metrics, outcome, "routine_webhook", k.ownerId());
  }

  /**
   * Routine 因当日上限没跑（托管，SIGLA-1949）：每个 UTC 日推一次所有者级系统通知（不计推送配额）。其余原因不在这里通知（凭证失效另有通知，
   * 总额度耗尽有耗尽卡）。
   */
  blocked(blocker: RoutineBlocker): void {
    const { k } = this;
    // 非活跃所有者不推（ownerNotice 也会跳过），别白占当日通知位
    if (blocker !== "routine_allowance" || !k.ownerActive()) return;
    const occurredAt = k.allowance.claimRoutinePausedNotice();
    if (occurredAt === null) return;
    const key = "routine_allowance_paused";
    void k.pushes
      .ownerNotice(key, occurredAt)
      .catch(() => "failed" as const)
      .then((outcome) => {
        // 没投出去：放回通知位，同日下一次被上限挡下时再投（幂等键按日派生，server 去重）
        if (outcome !== "pushed") k.allowance.releaseRoutinePausedNotice(occurredAt);
        recordPushOutcome(k.metrics, outcome, key, k.ownerId());
      });
  }

  /** 收件之后：接受 / 入队的问一次该派哪封（Routine 闲着就是刚收的这封）；不生效的记阻塞（同定时 Routine）。 */
  private async afterWebhookIntake(outcome: WebhookTestDeliveryResult): Promise<void> {
    const { k } = this;
    // 日量顶满（SIGLA-2446，ADR-0305 §8）：每 Routine 每 UTC 日第一次投所有者级安全提示（不计配额、不受静音影响）
    if (outcome.kind === "daily_limit" && outcome.firstToday) {
      const pushed = await k.pushes
        .webhookDailyLimitNotice(outcome.routineId)
        .catch(() => "failed" as const);
      recordPushOutcome(k.metrics, pushed, "webhook_daily_limit", k.ownerId());
      return;
    }
    if (outcome.kind === "accepted") {
      await this.dispatchNextWebhookDelivery(outcome.routineId);
    } else if (outcome.kind === "inactive") {
      this.blocked(outcome.blocker);
    }
  }

  /**
   * webhook 串行队列（SIGLA-2444，ADR-0305 §7）：该 Routine 没有 Run 在跑就给队头挂一个立即到点的派活 schedule（跨驱逐照样派）；排队超 5 min
   * 的在这里结案为 `stale`。重复挂同一封无害：到点回调见 Run 已建过即空操作。
   */
  private async dispatchNextWebhookDelivery(routineId: string): Promise<void> {
    const next = this.k.webhooks.nextWebhookDispatch(routineId);
    if (next !== null) await this.k.scheduler.webhookDispatches.arm(next);
  }

  /** 以 routine 来源起 Run：alarm 可能拉起的是刚从休眠唤醒的实例，先挂上该 bot 的 ThinkChat，在连的客户端才收得到。 */
  private submit(
    routine: Routine,
    runId: string,
    extra: Partial<Parameters<OwnerKernel["runtime"]["submit"]>[1]>,
  ) {
    this.k.router.attach(routine.botId);
    return this.k.runtime.submit(
      routine.botId,
      {
        text: routine.task,
        source: "routine",
        routineId: routine.routineId,
        modelSlot: routine.modelSlot,
        ...extra,
      },
      runId,
    );
  }

  /**
   * 定时 Routine 到点。生效式现算：模型接入（BYOK 凭证 / 托管额度与 Routine 日内上限）/ 所有者状态读库，全局暂停读 KV（fail-closed）；生效才以
   * routine 来源派活（task 即输入消息，不挂 propose 类 tool）。没跑的记一条运营日志（结局 + 原因，不含 task 内容）。
   */
  private async fire(payload: RoutineFirePayload): Promise<void> {
    const outcome = await this.k.routines.fire(payload.routineId, payload.fireAt, {
      activation: (slot) => this.activation(slot),
      submit: (routine, runId) =>
        bridgeRunRejection(async () => {
          await this.submit(routine, runId, {});
        }),
    });
    // 跑了的那次在 runs 里有据可查；没跑的只在这里留痕（不含 task 内容）。
    if (outcome.kind === "submitted") return;
    if (outcome.kind === "skipped") this.blocked(outcome.blocker);
    console.warn(
      JSON.stringify({
        event: "routine_fire_skipped",
        outcome: outcome.kind,
        ...(outcome.kind === "skipped" ? { blocker: outcome.blocker } : {}),
        user_id: this.k.ownerId(),
      }),
    );
  }

  /**
   * webhook 来件派活（SIGLA-2439）：按接受时分配的 `runId` 以 routine 来源发起 Run，来件作为外部数据块随输入消息（整段 body 包成 untrusted，
   * Run 开局污染）。没跑的记一条运营日志（结局 + 原因，不含来件内容 / 路径）。
   */
  private async dispatchWebhookDelivery(payload: WebhookDispatchPayload): Promise<void> {
    const outcome = await this.k.webhooks.dispatchWebhookDelivery(payload.deliveryId, {
      activation: (slot) => this.activation(slot),
      submit: (routine, runId, delivery) =>
        bridgeRunRejection(async () => {
          await this.submit(routine, runId, {
            delivery: delivery.delivery,
            externalData: [
              describeWebhookDelivery(delivery.delivery, delivery.parsed, crypto.randomUUID()),
            ],
          });
        }),
    });
    if (outcome.kind === "submitted") return;
    if (outcome.kind === "skipped") this.blocked(outcome.blocker);
    // 这一封没起 Run 就结案了（过期 / 不生效）：接着派同一 Routine 的下一封
    if (outcome.kind === "skipped" || outcome.kind === "expired") {
      await this.dispatchNextWebhookDelivery(outcome.routineId);
    }
    // waiting = 前一个 Run 还在跑，收尾时由 runSettled 再派；不算异常、不留痕
    if (outcome.kind === "waiting") return;
    console.warn(
      JSON.stringify({
        event: "routine_webhook_dispatch_skipped",
        outcome: outcome.kind,
        ...(outcome.kind === "skipped" ? { blocker: outcome.blocker } : {}),
        user_id: this.k.ownerId(),
      }),
    );
  }

  /**
   * 条件检查节拍到点。生效式同定时 Routine；HL 读每拍现造一个固定 mainnet 的 InfoClient（市场级走 colo 缓存），账户类只读所有者自己的 master
   * 地址。运营日志只记结局计数（不含条件内容 / 地址）。
   */
  private async checkTick(payload: CheckTickPayload): Promise<void> {
    const { k } = this;
    const meter = await k.hlMeter();
    const outcome: CheckTickOutcome = await k.checks.tick(payload.intervalMin, {
      activation: (slot) => this.activation(slot),
      readers: () =>
        createMarketConditionReader(
          createHyperliquidReaders(createBotInfoClient(meter, "mainnet")),
        ),
      owner: () => {
        const owner = k.db.owner.get();
        if (owner === null) throw new Error("owner row missing");
        // master 地址在 owner 行落库前已由 users 会话校验过（ADR-0189），这里只是收窄类型。
        return owner.masterAddress as Address;
      },
      submit: (routine, runId, hits) =>
        bridgeRunRejection(async () => {
          const run = await this.submit(routine, runId, {
            hits,
            externalData: hits.length === 0 ? [] : [describeRoutineHits(hits)],
          });
          // Run 已落线程（命中卡即输入消息）；推送只是它的一次投递，不等模型写完解读、也不因解读失败而不推。
          await this.pushRoutineHit(routine, run, hits);
        }),
      // connector 条件（ADR-0297，SIGLA-2403）：发布闸现读、读经连接的 ConnectorHttp、不经 admit / 不扣额度
      connectors: async () => ({
        closed: await k.connectors.closedConnectors(),
        calendarEvents: (connection, input) =>
          k.connectors.conditionCalendarEvents(this.fullConnection(connection.connectionId), input),
        mailboxDelta: (connection, input) =>
          k.connectors.conditionMailboxDelta(this.fullConnection(connection.connectionId), input),
        noTrainingModel: (routine) =>
          k.modelAccess.slotNoTraining(routine.modelSlot, botNeedsNoTraining(k.db, routine.botId)),
        needsReauth: (connection) =>
          k.connectors.noticeConditionReauth(this.fullConnection(connection.connectionId)),
      }),
    });
    this.recordCheck(payload, outcome, meter.total);
    if (outcome.kind === "skipped") this.blocked(outcome.blocker);
    // 跑通的检查在 routines（last_checked_at / Run）里有据可查；没跑 / 失败的只在这里留痕（不含条件内容 / 地址）。
    const failed =
      outcome.kind === "checked"
        ? outcome.routines.filter((r) => r.kind === "failed" || r.kind === "submit_failed")
        : [];
    if (outcome.kind !== "skipped" && failed.length === 0) return;
    console.warn(
      JSON.stringify({
        event: "check_not_completed",
        interval_min: payload.intervalMin,
        outcome: outcome.kind,
        ...(outcome.kind === "skipped" ? { blocker: outcome.blocker } : { failed: failed.length }),
        hl_weight: meter.total,
        user_id: k.ownerId(),
      }),
    );
  }

  /** routines 的连接事实只带 id / connector / 状态；读数要完整连接时按 id 取回（读数期间被删属竞态，抛错按检查失败处理）。 */
  private fullConnection(connectionId: string) {
    const connection = this.k.db.connections.get(connectionId);
    if (connection === null) throw new Error("connection no longer exists");
    return connection;
  }

  /**
   * `check` 指标：一拍一个数据点（真读过 HL 的拍才记；整拍跳过 / 全在退避里不记）。任一 Routine 失败 → failed，否则任一命中 → hit，否则 miss；
   * 延迟 = 执行时刻 − 节拍应到时刻，供出口条件「节拍按时 ≥ 99%」。
   */
  private recordCheck(payload: CheckTickPayload, outcome: CheckTickOutcome, hlWeight: number) {
    if (outcome.kind !== "checked") return;
    const hits = outcome.routines.filter((r) => r.kind === "hit").length;
    const failed = outcome.routines.filter(
      (r) => r.kind === "failed" || r.kind === "submit_failed",
    ).length;
    const misses = outcome.routines.filter((r) => r.kind === "miss").length;
    if (hits + failed + misses === 0) return;
    const result: CheckMetricOutcome = failed > 0 ? "failed" : hits > 0 ? "hit" : "miss";
    this.k.metrics.check({
      outcome: result,
      intervalMin: payload.intervalMin,
      latencyMs: Math.max(0, Date.now() - Date.parse(payload.at)),
      hits,
      failed,
      hlWeight,
    });
  }

  /** 命中推送：判定出错不能把已提交的 Run 记成 submit_failed，只留痕。 */
  private async pushRoutineHit(routine: Routine, run: Run, hits: readonly RunHit[]): Promise<void> {
    const { k } = this;
    const outcome = await k.pushes.routineHit(routine, run, hits).catch(() => "failed" as const);
    recordPushOutcome(k.metrics, outcome, "routine_hit", k.ownerId());
  }
}
