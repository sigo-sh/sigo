import type { ModelSlot } from "@sigla/agent-tooling";

import {
  routineBlocker,
  type RoutineActivationInput,
  type RoutineBlocker,
} from "../domain/calculators/routine/routineActivation";
import {
  secondsUntilNextUtcDay,
  WEBHOOK_DELIVERIES_PER_ROUTINE,
  webhookDedupeKeyOf,
  webhookInactiveReason,
  webhookQueueDecision,
  webhookQueuedExpired,
  webhookSignalStale,
  webhookUtcDayOf,
  type WebhookInactiveReason,
} from "../domain/calculators/routine/webhookIntake";
import type { Routine } from "../domain/entities/routine";
import { ownerSchedulable } from "../domain/value-objects/routine/hostVocab";
import {
  runDeliveryOf,
  webhookDeliveryViewOf,
  type RoutineWebhookAddress,
  type RunDelivery,
  type WebhookDayNoticeKind,
  type WebhookDeliveryOutcome,
  type WebhookDeliveryView,
} from "../domain/value-objects/routine/webhookDelivery";
import {
  parseWebhookDelivery,
  redactWebhookBody,
  type ParsedWebhookDelivery,
} from "../domain/value-objects/routine/webhookSignal";
import { sha256Hex } from "../infrastructure/crypto/routineWebhookSeal";
import type { WebhookDeliveryRecord } from "../infrastructure/sqlite/repositories/WebhookRepository";
import type { RoutinesRepositories } from "../infrastructure/sqlite/routinesDatabase";
import { RunRejectedError, type RoutineHost } from "./ports";

// webhook Routine 的入件用例（ADR-0305，SIGLA-2438 review 第 5 条从 `RoutineService` 拆出）：地址签发 / 轮换 / 撤销、真来件与测试来件的
// 收件判定（生效 / 日量 / 过期 / 去重 / 串行队列）、派活起 Run、投递记录。Routine 本身的增删改与排程仍归 `RoutineService`。

/** 签发一把 webhook 令牌（apps/bot：MAC key 环 + 对外 origin）：完整 URL 只交给调用方这一次，库里只落哈希与末 4 位。 */
export type WebhookTokenIssuer = () => Promise<{
  readonly url: string;
  readonly hash: string;
  readonly keyVersion: number;
  readonly last4: string;
}>;

export type WebhookAddressResult =
  | { readonly ok: true; readonly address: RoutineWebhookAddress }
  /** 不存在 / 不属于该 bot（`routine_not_found`），或触发器不是 webhook（`not_webhook`）。 */
  | { readonly ok: false; readonly error: "routine_not_found" | "not_webhook" };

/** 入口收到的一封来件的元数据（Worker 已验 MAC）：DO 只见令牌哈希，不见令牌原文。 */
export interface WebhookRequestMeta {
  readonly tokenHash: string;
  readonly contentType: string | null;
  /** 来源 IP（`CF-Connecting-IP`）与国家（`request.cf.country`）：投递记录排查泄露用（ADR-0305 §3 末条）。 */
  readonly sourceIp: string | null;
  readonly sourceCountry: string | null;
}

/** 入口收到的一封来件（Worker 已按 64 KiB 判过 413）。 */
export interface WebhookDeliveryRequest extends WebhookRequestMeta {
  readonly bytes: number;
  readonly bodySha256: string;
  /** UTF-8 解码（非法字节替换）后的原文。 */
  readonly body: string;
  /** `Idempotency-Key` / `webhook-id` header（Worker 已 trim、超长已哈希成 `sha256:<hex>`）；没有 = null。签名头一律不读。 */
  readonly idempotencyKey: string | null;
  readonly webhookId: string | null;
}

/** body 超 64 KiB 的来件（ADR-0305 §2 第 4 步）：只记元数据，记 `too_large`。 */
export interface WebhookOversizedRequest extends WebhookRequestMeta {
  /** `Content-Length` 声明值或流式读到放弃时的字节数。 */
  readonly bytes: number;
}

export type WebhookDeliveryAcceptance =
  /** 令牌查不到 / 已作废 / Routine 已不是 webhook：入口回与 MAC 不过字节级相同的 404。 */
  | { readonly kind: "not_found" }
  /** Routine 不生效：409 `ROUTINE_INACTIVE` + reason，记 `inactive`；`blocker` 是内部生效式原因（运营日志 / 阻塞记录用）。 */
  | {
      readonly kind: "inactive";
      readonly reason: WebhookInactiveReason;
      readonly blocker: RoutineBlocker;
    }
  /** 信号 `time` 过期：422 `SIGNAL_STALE`，记 `stale`。 */
  | { readonly kind: "stale"; readonly deliveryId: string }
  /**
   * 窗口内重复：记 `duplicate`，不起 Run。原件起过 / 还会起 Run → 200 `{ deliveryId, runId, duplicate: true }`（原 runId）；原件没起 Run
   * 就结案了（排队超时 `stale` / 派活时不生效 `inactive`）→ 200 `{ deliveryId, duplicate: true, outcome }`，不带永远不会建的 runId。
   */
  | { readonly kind: "duplicate"; readonly deliveryId: string; readonly runId: string }
  | {
      readonly kind: "duplicate";
      readonly deliveryId: string;
      readonly runId: null;
      readonly originalOutcome: WebhookDeliveryOutcome;
    }
  /** 该 Routine 当日接受量已满（ADR-0305 §7）：429 `DAILY_LIMIT`，`Retry-After` 到下一个 UTC 0 点；记 `daily_limit`。 */
  | {
      readonly kind: "daily_limit";
      readonly deliveryId: string;
      readonly retryAfterSec: number;
      /** 该 Routine 当日第一次顶满（SIGLA-2446）：调用方据此投一条所有者级系统通知 `webhook_daily_limit`。 */
      readonly firstToday: boolean;
      readonly routineId: string;
    }
  /** 该 Routine 的 FIFO 已满（ADR-0305 §7）：429 `ROUTINE_BUSY` + `Retry-After: 60`；记 `busy`。 */
  | { readonly kind: "busy"; readonly deliveryId: string }
  /**
   * 接受：202 `{ deliveryId, runId }`（runId 此刻已定）。`queued` = 该 Routine 正有 Run 在跑 / 有来件待派，进 FIFO 记 `queued`；否则记
   * `accepted`。都由 DO 内部异步派活（{@link WebhookIntakeService.nextWebhookDispatch} → `dispatchWebhookDelivery`），不在请求里 await。
   */
  | {
      readonly kind: "accepted";
      readonly deliveryId: string;
      readonly runId: string;
      readonly routineId: string;
      readonly queued: boolean;
    };

/** 重复来件的 200 响应体（hooks 入口与测试来件同口径）：原件没起 Run 时不带 runId、带原件结局。 */
export function webhookDuplicateBody(
  outcome: Extract<WebhookDeliveryAcceptance, { kind: "duplicate" }>,
) {
  return outcome.runId === null
    ? { deliveryId: outcome.deliveryId, duplicate: true as const, outcome: outcome.originalOutcome }
    : { deliveryId: outcome.deliveryId, runId: outcome.runId, duplicate: true as const };
}

export type WebhookTestDeliveryResult =
  | WebhookDeliveryAcceptance
  /** 测试来件只对本人名下的 webhook Routine。 */
  | { readonly kind: "routine_not_found" | "not_webhook" };

/** 派活时以 routine 来源发起 Run（带来件）。 */
export interface WebhookDispatchContext {
  activation(slot: ModelSlot): Promise<Omit<RoutineActivationInput, "enabled">>;
  submit(
    routine: Routine,
    runId: string,
    delivery: { readonly delivery: RunDelivery; readonly parsed: ParsedWebhookDelivery },
  ): Promise<void>;
}

export type WebhookDispatchOutcome =
  /** 来件不在 / 不再待派（Run 已建过 = 重放的派活，或已结案）/ Routine 已删或已不是 webhook。 */
  | { readonly kind: "stale" }
  /** 同一 Routine 还有 Run 在跑：不派，等它收尾再派队头（SIGLA-2444）。 */
  | { readonly kind: "waiting" }
  /** 排队超过 5 min：来件改记 `stale`、不起 Run（ADR-0305 §7）。调用方接着派下一封。 */
  | { readonly kind: "expired"; readonly routineId: string }
  /** 接受到派活之间 Routine 变得不生效：来件改记 `inactive`、不起 Run。调用方接着派下一封。 */
  | { readonly kind: "skipped"; readonly blocker: RoutineBlocker; readonly routineId: string }
  | { readonly kind: "submitted"; readonly runId: string };

/** DO 内两层限额的现值（KV `webhook.*`，ADR-0305 §7）。 */
export interface WebhookIntakeLimits {
  readonly dailyAcceptedPerRoutine: number;
  readonly queueDepth: number;
}

export interface WebhookIntakeServiceDeps {
  readonly db: RoutinesRepositories;
  /** 宿主（核心 bot）事实：所有者状态、Run 记录。 */
  readonly host: RoutineHost;
  readonly now: () => Date;
  readonly newRunId: () => string;
}

export class WebhookIntakeService {
  private readonly deps: WebhookIntakeServiceDeps;

  constructor(deps: WebhookIntakeServiceDeps) {
    this.deps = deps;
  }

  /**
   * 「生成地址」（ADR-0305 §3）：只对 webhook Routine；签发 = 轮换，旧令牌立即作废、无宽限期。完整 URL 只在这次回执里出现。
   */
  async generateWebhookAddress(
    botId: string,
    routineId: string,
    issue: WebhookTokenIssuer,
  ): Promise<WebhookAddressResult> {
    const routine = this.owned(botId, routineId);
    if (routine === null) return { ok: false, error: "routine_not_found" };
    if (routine.trigger.type !== "webhook") return { ok: false, error: "not_webhook" };
    const token = await issue();
    // issue 期间 Routine 可能被删 / 改离 webhook：落库前再核一次，免得给一条非 webhook Routine 挂上活令牌。
    const now = this.owned(botId, routineId);
    if (now === null) return { ok: false, error: "routine_not_found" };
    if (now.trigger.type !== "webhook") return { ok: false, error: "not_webhook" };
    this.deps.db.webhooks.issueToken(routineId, {
      hash: token.hash,
      keyVersion: token.keyVersion,
      last4: token.last4,
    });
    return {
      ok: true,
      address: { url: token.url, webhook: this.deps.db.webhooks.view(routineId) },
    };
  }

  /** 「撤销地址」（ADR-0305 §3）：只作废不签发，回到「尚未生成地址」。false = Routine 不存在 / 不属于该 bot。 */
  revokeWebhookAddress(botId: string, routineId: string): boolean {
    if (this.owned(botId, routineId) === null) return false;
    this.deps.db.webhooks.revokeTokens(routineId);
    return true;
  }

  /**
   * 收一封来件（ADR-0305 §2 表第 5 / 6 / 8 / 9 / 11 步，依序）：令牌哈希查不到 / 已作废 / Routine 已不是 webhook → `not_found`（作废未满
   * 30 天的旧令牌记 `unknown_token`，其余不记）；
   * 不生效 → 记 `inactive`；信号过期 → 记 `stale`；窗口内重复 → 记 `duplicate`、回原 runId；接受 → 写来件、分配 `runId`、记去重键。
   * 起 Run 由调用方异步派活（{@link dispatchWebhookDelivery}）。
   */
  async acceptWebhookDelivery(
    request: WebhookDeliveryRequest,
    activation: (slot: ModelSlot) => Promise<Omit<RoutineActivationInput, "enabled">>,
    limits: WebhookIntakeLimits,
  ): Promise<WebhookDeliveryAcceptance> {
    const { db } = this.deps;
    const routineOfToken = () => {
      const token = db.webhooks.findLiveToken(request.tokenHash);
      const routine = token === null ? null : db.routines.get(token.routineId);
      return routine !== null && routine.trigger.type === "webhook" ? routine : null;
    };
    const found = routineOfToken();
    if (found === null) {
      this.recordUnknownTokenDelivery(request);
      return { kind: "not_found" };
    }
    return this.intakeDelivery(
      found,
      { ...request, test: false },
      activation,
      limits,
      // await 之后重读：读生效式期间令牌可能被轮换 / 撤销、Routine 可能被删或改离 webhook。
      () => routineOfToken()?.routineId === found.routineId,
    );
  }

  /**
   * 旧令牌发来的请求（ADR-0305 §2 第 5 步 / §3）：令牌作废未满 30 天 → 以 `unknown_token` 记在原 Routine 下（入口照旧回 404，与 MAC 不过
   * 字节级相同），所有者在投递记录里能认出还没改地址的旧 alert；作废满 30 天 / 从没签发过 → 不记。不判生效、不去重、不起 Run。
   */
  private recordUnknownTokenDelivery(request: WebhookDeliveryRequest): void {
    const { db } = this.deps;
    const token = db.webhooks.findRecentlyRevokedToken(request.tokenHash);
    if (token === null || db.routines.get(token.routineId) === null) return;
    db.webhooks.recordDelivery({
      routineId: token.routineId,
      outcome: "unknown_token",
      runId: null,
      contentType: request.contentType,
      bytes: request.bytes,
      bodySha256: request.bodySha256,
      body: redactWebhookBody(request.body),
      dedupe: null,
      sourceIp: request.sourceIp,
      sourceCountry: request.sourceCountry,
      test: false,
    });
  }

  /**
   * body 超 64 KiB 的来件（ADR-0305 §2 第 4 步）：令牌认得出就以 `too_large` 记在该 Routine 下（不存 body、不哈希），认不出不记。
   * 入口照旧回 413。
   */
  recordOversizedWebhookDelivery(request: WebhookOversizedRequest): void {
    const { db } = this.deps;
    const token = db.webhooks.findLiveToken(request.tokenHash);
    const routine = token === null ? null : db.routines.get(token.routineId);
    if (routine === null || routine.trigger.type !== "webhook") return;
    db.webhooks.recordDelivery({
      routineId: routine.routineId,
      outcome: "too_large",
      runId: null,
      contentType: request.contentType,
      bytes: request.bytes,
      bodySha256: null,
      body: "",
      dedupe: null,
      sourceIp: request.sourceIp,
      sourceCountry: request.sourceCountry,
      test: false,
    });
  }

  /**
   * 设置页「发一条测试来件」（ADR-0305 §11 末条）：已登录会话的普通 API，不经公网入口；模拟一封只带 `id` / `time` 的无数据来件并标为
   * 测试，走与真来件同一套判定（不生效回 inactive），接受即起 Run。
   */
  async sendTestWebhookDelivery(
    botId: string,
    routineId: string,
    activation: (slot: ModelSlot) => Promise<Omit<RoutineActivationInput, "enabled">>,
    limits: WebhookIntakeLimits,
  ): Promise<WebhookTestDeliveryResult> {
    const routine = this.owned(botId, routineId);
    if (routine === null) return { kind: "routine_not_found" };
    if (routine.trigger.type !== "webhook") return { kind: "not_webhook" };
    const body = JSON.stringify({
      id: `test-${this.deps.newRunId()}`,
      time: this.deps.now().toISOString(),
    });
    const bytes = new TextEncoder().encode(body);
    return this.intakeDelivery(
      routine,
      {
        contentType: "application/json",
        bytes: bytes.byteLength,
        bodySha256: await sha256Hex(bytes),
        body,
        idempotencyKey: null,
        webhookId: null,
        sourceIp: null,
        sourceCountry: null,
        test: true,
      },
      activation,
      limits,
      () => {
        const now = this.owned(botId, routineId);
        return now !== null && now.trigger.type === "webhook";
      },
    );
  }

  /**
   * 收件主流程（ADR-0305 §2 表第 6–11 步依序）。`stillTarget` 在 await 生效式之后复核目标 Routine 仍可收件；之后判日量 / 过期 / 去重 /
   * 队列 / 写来件 / 分配 runId / 计日量全在同一个同步事务里，两封相同来件并发时只有先进事务的那封起 Run（ADR-0305 §2「与写来件同一事务」）。
   */
  private async intakeDelivery(
    target: Routine,
    request: Omit<WebhookDeliveryRequest, "tokenHash"> & { readonly test: boolean },
    activation: (slot: ModelSlot) => Promise<Omit<RoutineActivationInput, "enabled">>,
    limits: WebhookIntakeLimits,
    stillTarget: () => boolean,
  ): Promise<WebhookDeliveryAcceptance> {
    const { db } = this.deps;
    const blocker = this.schedulable()
      ? routineBlocker({ enabled: target.enabled, ...(await activation(target.modelSlot)) })
      : "owner_inactive";
    // 名叫 secret / token / password 的顶层键落库前脱敏（ADR-0305 §4）；派活从这份解析，敏感值也就到不了模型。
    // 信号 `id` / `time` 不受脱敏影响。
    const body = redactWebhookBody(request.body);
    const base = {
      routineId: target.routineId,
      contentType: request.contentType,
      bytes: request.bytes,
      bodySha256: request.bodySha256,
      body,
      sourceIp: request.sourceIp,
      sourceCountry: request.sourceCountry,
      test: request.test,
    };
    return db.webhooks.intake((): WebhookDeliveryAcceptance => {
      if (!stillTarget()) return { kind: "not_found" };
      if (blocker !== null) {
        db.webhooks.recordDelivery({ ...base, outcome: "inactive", runId: null, dedupe: null });
        return { kind: "inactive", reason: webhookInactiveReason(blocker), blocker };
      }
      const now = this.deps.now();
      const day = webhookUtcDayOf(now);
      if (db.webhooks.acceptedOn(target.routineId, day) >= limits.dailyAcceptedPerRoutine) {
        const record = db.webhooks.recordDelivery({
          ...base,
          outcome: "daily_limit",
          runId: null,
          dedupe: null,
        });
        return {
          kind: "daily_limit",
          deliveryId: record.deliveryId,
          retryAfterSec: secondsUntilNextUtcDay(now),
          firstToday: this.claimDayNotice(target.routineId, "daily_limit"),
          routineId: target.routineId,
        };
      }
      const { signal } = parseWebhookDelivery(body);
      if (webhookSignalStale(signal.time, this.deps.now())) {
        const record = db.webhooks.recordDelivery({
          ...base,
          outcome: "stale",
          runId: null,
          dedupe: null,
        });
        this.claimDayNotice(target.routineId, "stale");
        return { kind: "stale", deliveryId: record.deliveryId };
      }
      const key = webhookDedupeKeyOf({
        idempotencyKey: request.idempotencyKey,
        webhookId: request.webhookId,
        signalId: signal.id ?? null,
        bodySha256: request.bodySha256,
      });
      const dedupe = { source: key.source, key: key.key };
      const hit = db.webhooks.findDedupe(target.routineId, dedupe);
      if (hit !== null) {
        // 重复记录照旧挂原件分配的 runId（表约束 duplicate ⇒ run_id 非空）；原件结案时没起 Run（`closePending` 清了它的 run_id）
        // 就不对外回这个永远不会建的 runId，改回原件结局
        const original = db.webhooks.getDelivery(hit.deliveryId);
        const record = db.webhooks.recordDelivery({
          ...base,
          outcome: "duplicate",
          runId: hit.runId,
          dedupe,
        });
        return original !== null && original.runId === null
          ? {
              kind: "duplicate",
              deliveryId: record.deliveryId,
              runId: null,
              originalOutcome: original.outcome,
            }
          : { kind: "duplicate", deliveryId: record.deliveryId, runId: hit.runId };
      }
      // 串行队列（ADR-0305 §7）：先把排队超 5 min 的结案（腾出深度），再看该 Routine 有没有 Run 在跑 / 来件待派
      const pending = this.expireStalePending(target.routineId);
      const decision = webhookQueueDecision({
        running: this.deps.host.hasRunningRun(target.routineId),
        pending: pending.length,
        queued: pending.filter((delivery) => delivery.outcome === "queued").length,
        queueDepth: limits.queueDepth,
      });
      if (decision === "busy") {
        const record = db.webhooks.recordDelivery({
          ...base,
          outcome: "busy",
          runId: null,
          dedupe,
        });
        this.claimDayNotice(target.routineId, "busy");
        return { kind: "busy", deliveryId: record.deliveryId };
      }
      const runId = this.deps.newRunId();
      const record = db.webhooks.recordDelivery({ ...base, outcome: decision, runId, dedupe });
      db.webhooks.putDedupe(
        target.routineId,
        dedupe,
        { deliveryId: record.deliveryId, runId },
        key.windowMs,
      );
      db.webhooks.countAccepted(target.routineId, day);
      return {
        kind: "accepted",
        deliveryId: record.deliveryId,
        runId,
        routineId: target.routineId,
        queued: decision === "queued",
      };
    });
  }

  /** 把该 Routine 排队超 5 min 的待派来件改记 `stale`，返回剩下的待派来件（到达顺序）。 */
  private expireStalePending(routineId: string): WebhookDeliveryRecord[] {
    const { db } = this.deps;
    const now = this.deps.now();
    return db.webhooks
      .listPending(routineId, (runId) => this.deps.host.runExists(runId))
      .filter((delivery) => {
        if (!webhookQueuedExpired(delivery.receivedAt, now)) return true;
        if (
          db.webhooks.closePending(delivery.deliveryId, "stale", (runId) =>
            this.deps.host.runExists(runId),
          )
        )
          this.claimDayNotice(routineId, "stale");
        return false;
      });
  }

  /**
   * 占「每日首次」标记（SIGLA-2446，ADR-0305 §8）：`stale` / `busy` / `daily_limit` 不推送，每 Routine 每 UTC 日每种第一次时线程出一条系统
   * 提示（Routine 视图 `webhook.todayNotices` 投影）。返回是否当日首次。
   */
  private claimDayNotice(routineId: string, kind: WebhookDayNoticeKind): boolean {
    return this.deps.db.webhooks.claimDayNotice(routineId, webhookUtcDayOf(this.deps.now()), kind);
  }

  /**
   * 该派哪一封（SIGLA-2444，ADR-0305 §7）：排队超 5 min 的先结案为 `stale`；该 Routine 还有 Run 在跑 → null（等它收尾再问）；否则队头。
   * 收件之后、Run 收尾之后、派活跳过之后都来问一次，派活由调用方挂 schedule（跨驱逐照样到点）。
   */
  nextWebhookDispatch(routineId: string): string | null {
    const { db } = this.deps;
    return db.webhooks.intake(() => {
      const pending = this.expireStalePending(routineId);
      if (pending.length === 0 || this.deps.host.hasRunningRun(routineId)) return null;
      return pending[0]!.deliveryId;
    });
  }

  /** 投递记录（ADR-0305 §11）：该 Routine 最近的来件。null = Routine 不存在 / 不属于该 bot。 */
  listWebhookDeliveries(botId: string, routineId: string): WebhookDeliveryView[] | null {
    if (this.owned(botId, routineId) === null) return null;
    return this.deps.db.webhooks
      .listDeliveries(routineId, WEBHOOK_DELIVERIES_PER_ROUTINE)
      .map(webhookDeliveryViewOf);
  }

  /**
   * 派活（DO 内部异步，接受之后）：按来件记录里分配好的 `runId` 以 routine 来源发起 Run，来件作为外部数据块随输入消息。Run 已建过
   *（派活回调被重放）/ Routine 已删或改离 webhook → 不起；此刻不生效 → 跳过（来件记录不改写）。
   */
  async dispatchWebhookDelivery(
    deliveryId: string,
    context: WebhookDispatchContext,
  ): Promise<WebhookDispatchOutcome> {
    const { db } = this.deps;
    const delivery = db.webhooks.getDelivery(deliveryId);
    if (
      delivery === null ||
      (delivery.outcome !== "accepted" && delivery.outcome !== "queued") ||
      delivery.runId === null
    ) {
      return { kind: "stale" };
    }
    if (this.deps.host.runExists(delivery.runId)) return { kind: "stale" };
    const routine = db.routines.get(delivery.routineId);
    if (routine === null || routine.trigger.type !== "webhook") return { kind: "stale" };
    const { routineId } = routine;
    // 同一 Routine 至多一个 Run：前一个还在跑就不派，收尾时再派队头（ADR-0305 §7）
    if (this.deps.host.hasRunningRun(routineId)) return { kind: "waiting" };
    if (webhookQueuedExpired(delivery.receivedAt, this.deps.now())) {
      if (db.webhooks.closePending(deliveryId, "stale", (runId) => this.deps.host.runExists(runId)))
        this.claimDayNotice(routineId, "stale");
      return { kind: "expired", routineId };
    }
    const activation = () => context.activation(routine.modelSlot);
    // 派活时重算生效式（排队期间可能被暂停 / 额度耗尽 / 凭证失效）：不生效记 `inactive`、不起 Run
    const skip = (blocker: RoutineBlocker): WebhookDispatchOutcome => {
      db.webhooks.closePending(deliveryId, "inactive", (runId) => this.deps.host.runExists(runId));
      return { kind: "skipped", blocker, routineId };
    };
    const blocker = this.schedulable()
      ? routineBlocker({ enabled: routine.enabled, ...(await activation()) })
      : "owner_inactive";
    if (blocker !== null) return skip(blocker);
    try {
      // 来件记录里存的是脱敏后的原文；解析是纯函数，派活时现解析（ADR-0305 §4）
      const parsed = parseWebhookDelivery(delivery.body);
      await context.submit(routine, delivery.runId, {
        delivery: runDeliveryOf(delivery, parsed),
        parsed,
      });
    } catch (error) {
      if (error instanceof RunRejectedError) {
        const now = routineBlocker({ enabled: routine.enabled, ...(await activation()) });
        return skip(now ?? "credential");
      }
      throw error;
    }
    db.routines.recordCheck(routine.routineId, null);
    return { kind: "submitted", runId: delivery.runId };
  }

  private schedulable(): boolean {
    return ownerSchedulable(this.deps.host.ownerStatus());
  }

  private owned(botId: string, routineId: string): Routine | null {
    const routine = this.deps.db.routines.get(routineId);
    return routine !== null && routine.botId === botId ? routine : null;
  }
}
