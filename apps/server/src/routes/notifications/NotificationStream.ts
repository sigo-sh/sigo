import { DurableObject } from "cloudflare:workers";

import {
  enqueue,
  ensureOutboxSchema,
  runSelfArmedAlarm,
  trackAlarmWrites,
  type SinkRegistry,
  type TrackedAlarmStorage,
} from "@sigla/durable-work";
import {
  createFillStreamStore,
  FillStream,
  HlNotificationSource,
} from "@sigla/notifications/server";
import { currentTraceCarrierOrNull } from "@sigla/observability/cloudflare";
import { isValidAddress } from "@sigla/shared-kernel/server";

import type { Env } from "../../bindings";
import { drainPushOutbox, FILL_PUSH_TOPIC, pushOutboxSinks } from "../../platform/outboxSinks";
import { fillNotificationsAvailable, fillStreamOwners } from "./notificationsServer";

/** alarm 的兜底间隔：`tick` 抛错时这条链也在一分钟后重来（ADR-0330 §2「先排后干」）。 */
const FILL_STREAM_ALARM_FALLBACK_MS = 60_000;

/**
 * fills 数据源的 DO 类壳（SIG-126）：一个免费 pilot 共享一条账户 WS。订阅对齐、断线恢复、窗口合并与导出都在
 * `@sigla/notifications/server` 的 `FillStream`；这里只做装配与 alarm。到期窗口的意图与删窗口同一事务入 outbox，
 * 同一拍由 `drainOutbox` 投进 txn 车道（ADR-0330 §3，SIG-131）。
 */
export class NotificationStream extends DurableObject<Env> {
  private readonly stream: FillStream;
  private readonly outboxSinks: SinkRegistry;
  /** 本 DO 的 alarm 写一律经它：`runSelfArmedAlarm` 按写计数判断这一拍有没有重挂（SIG-52 review #7）。 */
  private readonly alarms: TrackedAlarmStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.alarms = trackAlarmWrites(ctx.storage);
    ensureOutboxSchema(ctx.storage.sql);
    this.outboxSinks = pushOutboxSinks(env);
    this.stream = new FillStream({
      store: createFillStreamStore(ctx.storage),
      alarms: this.alarms,
      waitUntil: (promise) => ctx.waitUntil(promise),
      available: () => fillNotificationsAvailable(this.env) && !!this.env.USER_DB,
      owners: () => this.fillOwners(),
      sink: () => ({
        enqueue: (intent) => {
          enqueue(ctx.storage.sql, FILL_PUSH_TOPIC, intent, {
            now: Date.now(),
            trace: currentTraceCarrierOrNull(),
          });
        },
      }),
      deliver: () => drainPushOutbox(ctx.storage.sql, this.outboxSinks),
      openSource: (onConnection) => new HlNotificationSource(onConnection),
      isValidAccount: isValidAddress,
      now: () => Date.now(),
      log: (event, fields) => console.warn(JSON.stringify({ event, ...fields })),
    });
  }

  /** 活跃 fills 订阅的主人（经推送仓储 + users 门取）；FillStream 只在订阅集合可能变了时调它。 */
  private fillOwners() {
    return fillStreamOwners(this.env);
  }

  /** 订阅集合可能变了（开通 / 撤订 / 撤设备 / cron / 重连）：重读主人再对齐。 */
  sync(): Promise<void> {
    return this.stream.sync();
  }

  status(): { connection: string; error: string | null } {
    return this.stream.status();
  }

  override async alarm(): Promise<void> {
    await runSelfArmedAlarm(this.alarms, {
      name: "fill_stream_tick",
      fallbackMs: FILL_STREAM_ALARM_FALLBACK_MS,
      run: () => this.stream.tick(),
    });
  }
}
