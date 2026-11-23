import { DurableObject } from "cloudflare:workers";

import { enqueue, ensureOutboxSchema, nextOutboxDueAt, runAlarm } from "@sigla/durable-work";
import type { SignPushIntent } from "@sigla/notifications/contract";
import { currentTraceCarrierOrNull } from "@sigla/observability/cloudflare";
import {
  applySignRequestEvent,
  canOpenSignRequest,
  createD1DeviceSessionRepository,
  isSignRequestPending,
  SESSION_ENDED_CLOSE_CODE,
  SESSION_ENDED_FRAME_TYPE,
  type SignatureRsv,
  type SignRequest,
  type SignRequestActor,
  type SignRequestEvent,
} from "@sigla/users/server";

import type { Env } from "../../../bindings";
import { drainPushOutbox, pushOutboxSinks, SIGN_PUSH_TOPIC } from "../../../platform/outboxSinks";
import { notificationsAvailable } from "../../notifications/notificationsServer";
import { BEARER_WS_PROTOCOL, closeReplyCode } from "../socketProtocol";
import { hyperliquidRelay, stepAgentRemoval, type AgentRemoval } from "./agentRemovalRelay";
import {
  INBOX_CLIENT_HEADER,
  INBOX_IP_HASH_HEADER,
  INBOX_SESSION_HEADER,
  phoneView,
  type PhoneSignInboxRpc,
  type SignRequestOutcome,
} from "./signInboxRpc";

/** alarm 的兜底间隔：某一段抛错时一分钟后重来（ADR-0330 §2「先排后干」）。 */
const INBOX_ALARM_FALLBACK_MS = 60_000;
const REQUEST_PREFIX = "req:";

/** 手机实时通道连接上挂的附件：接入时的出口网络哈希（无 IP 头为 null），只在 DO 内用、不出线。 */
interface SocketAttachment {
  readonly ipHash: string | null;
}
const REMOVALS_KEY = "removals";
/** 结局（已签 / 拒绝 / 过期 / 作废）留 10 分钟给发起端取，之后删。 */
const RESOLVED_RETENTION_MS = 10 * 60_000;
/** 已结束的撤销留 1 小时供手机查看结果。 */
const REMOVAL_RETENTION_MS = 60 * 60_000;
/**
 * 手机待签请求 inbox（ADR-0207 §2）+ 设备 agent 撤销中继（§6），每个 `user_id` 一个实例。
 *
 * 状态只在 DO 存储里：一次性、2 分钟、先签者胜都靠单实例串行保证。送达 = 系统推送（写入待签的同一事务入 outbox，
 * alarm 投 txn 车道，ADR-0330 §3）+ 这里的可休眠 WebSocket（App 前台实时通道）+ 手机拉取列表兜底。server 不解析 payload（ADR-0083）。
 */
export class PhoneSignInbox extends DurableObject<Env> implements PhoneSignInboxRpc {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ensureOutboxSchema(ctx.storage.sql);
  }

  async create(request: SignRequest, now: number): Promise<SignRequestOutcome> {
    const requests = await this.requests();
    if (!canOpenSignRequest(requests, request.initiator.sessionId, now))
      return { ok: false, error: "SIGN_REQUEST_LIMIT" };
    // 待签与它的推送意图同成同败：推送栈关着的 env 不排意图。
    const intent = notificationsAvailable(this.env) ? signPushIntent(request) : null;
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.kv.put(REQUEST_PREFIX + request.requestId, request);
      if (intent !== null)
        enqueue(this.ctx.storage.sql, SIGN_PUSH_TOPIC, intent, {
          now: Date.now(),
          trace: currentTraceCarrierOrNull(),
        });
    });
    this.pushToPhones(request);
    await this.schedule();
    return { ok: true, request };
  }

  /** 手机拉取：本用户全部仍待签的请求。 */
  async pending(now: number): Promise<readonly SignRequest[]> {
    return (await this.requests())
      .filter((request) => isSignRequestPending(request, now))
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  async read(requestId: string, by: SignRequestActor, now: number): Promise<SignRequestOutcome> {
    return this.apply(requestId, { type: "read", by }, now);
  }

  async reject(requestId: string, by: SignRequestActor, now: number): Promise<SignRequestOutcome> {
    return this.apply(requestId, { type: "reject", by }, now);
  }

  async sign(
    requestId: string,
    by: SignRequestActor,
    signatures: readonly SignatureRsv[],
    now: number,
  ): Promise<SignRequestOutcome> {
    const request = await this.ctx.storage.get<SignRequest>(REQUEST_PREFIX + requestId);
    if (!request) return { ok: false, error: "SIGN_REQUEST_NOT_FOUND" };
    // 请求绑定发起会话：会话已结束（登出 / 被顶掉）就作废，不把签名交给已不存在的设备。
    if (
      request.kind !== "revokeDevice" &&
      request.status === "pending" &&
      !(await this.initiatorLive(request, now))
    ) {
      await this.apply(
        requestId,
        { type: "sessionEnded", sessionId: request.initiator.sessionId },
        now,
      );
      return { ok: false, error: "SIGN_REQUEST_CLOSED" };
    }
    return this.apply(requestId, { type: "sign", by, signatures }, now);
  }

  /**
   * 会话结束（本机退出 / 被手机登出 / 被同名顶掉 / 撤销中继确认）：它挂着的待签全部作废（撤销设备的除外），
   * 并把这台电脑的实时通道推「会话已结束」后以 4401 关掉——电脑据此当场清本机会话（SIGLA-1705）。
   */
  async sessionEnded(sessionId: string, now: number): Promise<void> {
    for (const request of await this.requests())
      await this.apply(request.requestId, { type: "sessionEnded", sessionId }, now);
    this.disconnectSession(sessionId);
  }

  async enqueueRemovals(items: readonly AgentRemoval[]): Promise<readonly AgentRemoval[]> {
    const queue = await this.removalQueue();
    const active = new Set(
      queue
        .filter((item) => item.status === "queued" || item.status === "submitted")
        .map((i) => i.agentAddress),
    );
    // 同一把 agent 已在队里就不重复排（手机重试提交）。
    const fresh = items.filter((item) => !active.has(item.agentAddress));
    await this.ctx.storage.put(REMOVALS_KEY, [...queue, ...fresh]);
    await this.schedule(0);
    return [...queue, ...fresh];
  }

  async removals(): Promise<readonly AgentRemoval[]> {
    return this.removalQueue();
  }

  override fetch(request: Request): Response {
    const sessionId = request.headers.get(INBOX_SESSION_HEADER);
    const client = request.headers.get(INBOX_CLIENT_HEADER);
    if (
      request.headers.get("Upgrade")?.toLowerCase() !== "websocket" ||
      !sessionId ||
      (client !== "mobile" && client !== "web" && client !== "desktop")
    )
      return Response.json({ error: "UPGRADE_REQUIRED" }, { status: 426 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [client === "mobile" ? "mobile" : "computer", sessionId]);
    // 接入时的出口网络哈希随连接存（休眠后仍在），推新请求时逐连接算 `sameNetwork`。
    const attachment: SocketAttachment = { ipHash: request.headers.get(INBOX_IP_HASH_HEADER) };
    pair[1].serializeAttachment(attachment);
    return new Response(null, {
      status: 101,
      webSocket: pair[0],
      headers: { "Sec-WebSocket-Protocol": BEARER_WS_PROTOCOL },
    });
  }

  override webSocketMessage(): void {
    // 只下行：签名 / 拒绝走 HTTP（要有响应码，且每次复验会话）。
  }

  override webSocketClose(ws: WebSocket, code: number): void {
    ws.close(closeReplyCode(code), "closed");
  }

  override async alarm(): Promise<void> {
    const now = Date.now();
    await runAlarm(this.ctx.storage, {
      fallbackMs: INBOX_ALARM_FALLBACK_MS,
      tasks: [
        {
          name: "expire_requests",
          run: async () => {
            for (const request of await this.requests()) {
              if (request.status === "pending") {
                await this.apply(request.requestId, { type: "expire" }, now);
              } else if ((request.resolvedAt ?? request.expiresAt) + RESOLVED_RETENTION_MS <= now) {
                await this.ctx.storage.delete(REQUEST_PREFIX + request.requestId);
              }
            }
            return null;
          },
        },
        {
          // 撤销队列的下一步（提交 / 轮询 HL）；回它要求的重试时刻。
          name: "agent_removals",
          run: async () => {
            const relayDelay = await this.stepRemovals(now);
            return relayDelay === null ? null : now + relayDelay;
          },
        },
        {
          // 推送 outbox：投新待签的系统推送，失败按退避重排。
          name: "push_outbox",
          run: () => drainPushOutbox(this.ctx.storage.sql, pushOutboxSinks(this.env)),
        },
        {
          // 状态里最早的到期时刻（待签过期 / 已结请求与撤销记录的留存期满）；重算在前两段之后，读到的是干完活的状态。
          name: "next_due",
          run: () => this.nextStateDueAt(),
        },
      ],
    });
  }

  private async stepRemovals(now: number): Promise<number | null> {
    const live = (item: AgentRemoval) => item.status === "queued" || item.status === "submitted";
    const head = (await this.removalQueue()).find(live);
    let stepped: AgentRemoval | undefined;
    let retryInMs: number | null = null;
    if (head) {
      if (!this.env.HYPERLIQUID_API_URL) throw new Error("HYPERLIQUID_API_URL missing");
      const step = await stepAgentRemoval(
        head,
        hyperliquidRelay(this.env.HYPERLIQUID_API_URL),
        now,
      );
      stepped = step.item;
      retryInMs = step.retryInMs;
    }
    // 提交 / 轮询 HL 期间 input gate 是开着的：期间排进来的撤销不能被覆盖，故 await 之后重读再按 id 合并。
    const queue = (await this.removalQueue())
      .map((item) => (stepped && item.id === stepped.id ? stepped : item))
      .filter((item) => live(item) || (item.finishedAt ?? now) + REMOVAL_RETENTION_MS > now);
    await this.ctx.storage.put(REMOVALS_KEY, queue);
    if (stepped?.status === "done" && this.env.USER_DB) {
      await createD1DeviceSessionRepository(
        this.env.USER_DB.withSession("first-primary"),
      ).endByAgent(this.userId(), stepped.agentAddress, new Date(now).toISOString());
      await this.sessionEnded(stepped.sessionId, now);
    }
    // 这条结束了就紧接着提下一条（HL 同账户只允许一个 removal 在途，串行即可）。
    return retryInMs ?? (queue.some(live) ? 0 : null);
  }

  private async apply(
    requestId: string,
    event: SignRequestEvent,
    now: number,
  ): Promise<SignRequestOutcome> {
    const request = await this.ctx.storage.get<SignRequest>(REQUEST_PREFIX + requestId);
    if (!request) return { ok: false, error: "SIGN_REQUEST_NOT_FOUND" };
    const result = applySignRequestEvent(request, event, now);
    if (result.request.status !== request.status) {
      await this.save(result.request);
      const frame = {
        type: "signRequest.status",
        requestId,
        status: result.request.status,
      } as const;
      this.broadcast("computer", result.request.initiator.sessionId, frame);
      this.broadcast("mobile", null, frame);
    }
    return result.ok ? { ok: true, request: result.request } : { ok: false, error: result.error };
  }

  private async initiatorLive(request: SignRequest, now: number): Promise<boolean> {
    if (!this.env.USER_DB) return false;
    return createD1DeviceSessionRepository(this.env.USER_DB.withSession("first-primary")).isLive(
      request.userId,
      request.initiator.sessionId,
      new Date(now).toISOString(),
    );
  }

  private disconnectSession(sessionId: string): void {
    const frame = JSON.stringify({ type: SESSION_ENDED_FRAME_TYPE });
    for (const socket of this.ctx.getWebSockets(sessionId)) {
      try {
        socket.send(frame);
        socket.close(SESSION_ENDED_CLOSE_CODE, "SESSION_ENDED");
      } catch {
        // 已断开的连接不用再关。
      }
    }
  }

  /**
   * 新请求推给每台手机：`sameNetwork` 是观察者相对量，按各连接接入时的出口逐个算（SIGLA-2113），
   * 不能一帧广播给所有手机。
   */
  private pushToPhones(request: SignRequest) {
    for (const socket of this.ctx.getWebSockets("mobile")) {
      const attachment = socket.deserializeAttachment() as SocketAttachment | null;
      try {
        socket.send(
          JSON.stringify({
            type: "signRequest",
            request: phoneView(request, attachment?.ipHash ?? null),
          }),
        );
      } catch {
        // 断开的连接不影响状态推进。
      }
    }
  }

  private broadcast(audience: "mobile" | "computer", sessionId: string | null, frame: unknown) {
    const payload = JSON.stringify(frame);
    for (const socket of this.ctx.getWebSockets(audience)) {
      if (sessionId !== null && !this.ctx.getTags(socket).includes(sessionId)) continue;
      try {
        socket.send(payload);
      } catch {
        // 断开的连接不影响状态推进。
      }
    }
  }

  private async requests(): Promise<SignRequest[]> {
    return [...(await this.ctx.storage.list<SignRequest>({ prefix: REQUEST_PREFIX })).values()];
  }

  private async removalQueue(): Promise<AgentRemoval[]> {
    return (await this.ctx.storage.get<AgentRemoval[]>(REMOVALS_KEY)) ?? [];
  }

  private async save(request: SignRequest): Promise<void> {
    await this.ctx.storage.put(REQUEST_PREFIX + request.requestId, request);
  }

  /** 状态里各项的到期时刻：待签过期、已结请求留存期满、撤销记录留存期满。 */
  private async stateDueTimes(): Promise<number[]> {
    const times: number[] = [];
    for (const request of await this.requests())
      times.push(
        request.status === "pending"
          ? request.expiresAt
          : (request.resolvedAt ?? request.expiresAt) + RESOLVED_RETENTION_MS,
      );
    for (const item of await this.removalQueue())
      if (item.finishedAt !== undefined) times.push(item.finishedAt + REMOVAL_RETENTION_MS);
    return times;
  }

  private async nextStateDueAt(): Promise<number | null> {
    const times = await this.stateDueTimes();
    return times.length === 0 ? null : Math.max(Date.now(), Math.min(...times));
  }

  /** 单闹钟：最早的待签到期 / 结局清理 / 撤销中继下一步，取最早者。 */
  private async schedule(relayDelayMs: number | null = null): Promise<void> {
    const now = Date.now();
    const times = await this.stateDueTimes();
    if (relayDelayMs !== null) times.push(now + relayDelayMs);
    const outboxDue = nextOutboxDueAt(this.ctx.storage.sql);
    if (outboxDue !== null) times.push(outboxDue);
    if (times.length === 0) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const next = Math.max(now, Math.min(...times));
    const current = await this.ctx.storage.getAlarm();
    if (current === null || next < current) await this.ctx.storage.setAlarm(next);
  }

  private userId(): string {
    const name = this.ctx.id.name;
    if (name === undefined) throw new Error("inbox durable object has no name");
    return name;
  }
}

/** 新待签的系统推送意图：锁屏只带待签种类，不带 payload（ADR-0207 §2）；幂等键按请求 id。 */
function signPushIntent(request: SignRequest): SignPushIntent {
  return {
    v: 1,
    kind: "sign",
    intentId: `sign:${request.requestId}`,
    userId: request.userId,
    requestId: request.requestId,
    signKind: request.kind,
    expiresAt: new Date(request.expiresAt).toISOString(),
  };
}
