import { createCipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  compareInboxEntries,
  inboxRequestSchema,
  terminalReferenceSchema,
  type InboxEntry,
  type InboxRequest,
  type InboxResolution,
  type TerminalInbox,
  type TerminalReference,
} from "@sigo/terminals/contract";
import { z } from "zod";

import {
  deliverySchema,
  liveActivityAssociatedData,
  MAX_LIVE_ACTIVITY_INSTALLATIONS,
  MAX_SEALED_FRONT_LENGTH,
  MAX_SEALED_PUSH_LENGTH,
  PUSH_PLACEHOLDER,
  PUSH_REQUEST_CATEGORY,
  pushAssociatedData,
  pushGatewayPath,
  pushRegistrationSchema,
  type PushAlertState,
  type PushContent,
  type PushPlatform,
  type LiveActivityFront,
  type LiveActivityReport,
  type PushRegistration,
  type PushRegistrationForGatewayInput,
  type SealedPushMessage,
} from "./contract.ts";
import {
  CREDENTIAL_VIA_PREFIX,
  GatewayCredentials,
  LIVE_ACTIVITY_HEARTBEAT_MS,
} from "./gateway-credentials.ts";
import type { InboxProjectionOrigin, InboxSource } from "./inbox-marks.ts";
import { PushGatewayClient, type PushGatewayConfig } from "./push-gateway-client.ts";

export {
  InboxMarks,
  SNOOZE_MS,
  type InboxMarksOptions,
  type InboxProjectionOrigin,
  type InboxSource,
} from "./inbox-marks.ts";
export type { PushGatewayConfig } from "./push-gateway-client.ts";

/**
 * 推送怎么发出去。切换期几条路并存：有 `gateway` 时，手机登记附了官方网关凭据（登录自建服务的官方 App）
 * 就拿凭据交给官方网关；否则挂着的服务有网关时，设备登记同步到网关、投递交给网关转发；服务没有网关
 *（旧版）或没挂账号时直连 Expo Push。
 */
export interface NotificationsOptions {
  /** 直连 Expo Push 的地址：只认 https://exp.host 和本机测试地址。 */
  expoOrigin?: string | undefined;
  expoAccessToken?: string | undefined;
  gateway?: PushGatewayConfig | undefined;
}

/** 推送循环向环境要的三件事：终端是否正被设备在前台查看、电脑是否没人在用，以及屏幕末尾几行。 */
export interface PushContext {
  /** 有受信设备正在前台查看这个终端时为 true，此时不推送。 */
  viewing(reference: TerminalReference): boolean;
  /**
   * 电脑此刻没人在用：桌面报告锁屏 / 空闲，或根本没有桌面报告离开状态（命令行宿主）。
   * 登记了「只在离开电脑时提醒」的设备，只在这时收到已完成。
   */
  away(): boolean;
  /** 终端屏幕末尾至多 `lines` 行；读不到时返回空数组。 */
  tail(reference: TerminalReference, lines: number, signal: AbortSignal): Promise<string[]>;
}

const gatewayRowSchema = z.object({
  device: z.string(),
  service: z.string(),
  token: z.string(),
  platform: z.string(),
});
const ticketSchema = z.object({
  status: z.enum(["ok", "error"]),
  id: z.string().optional(),
  details: z.object({ error: z.string().optional() }).optional(),
});

const recipientSchema = pushRegistrationSchema.extend({
  device: z.string(),
  registeredAt: z.number().int(),
  // SQLite 没有布尔：列里存 0 / 1。
  doneOnlyWhenAway: z
    .number()
    .int()
    .transform((value) => value !== 0),
});
type Recipient = z.infer<typeof recipientSchema>;
const receiptRequestSchema = z.object({
  id: z.uuid(),
  device: z.string(),
  ticket: z.string(),
  token: z.string(),
  via: z.string(),
});
/** 有待查回执时最短的唤醒间隔。 */
const RECEIPT_MIN_WAIT_MS = 1000;
const PUSH_TTL_SECONDS = 24 * 60 * 60;
const RECEIPT_RETRY_MS = 60_000;
/** 提醒里最多带的屏幕末尾行数。 */
const TAIL_LINES = 6;
/** AES-GCM 的 IV 与认证标签在明文之外占的字节。 */
const SEAL_OVERHEAD_BYTES = 12 + 16;
/** base64 之前，密封明文最多能有的字节数。 */
const MAX_PUSH_PLAINTEXT_BYTES = (MAX_SEALED_PUSH_LENGTH / 4) * 3 - SEAL_OVERHEAD_BYTES;

/**
 * 三档提醒：等你处理打断专注（time-sensitive），出错正常提醒（active），已完成静默进通知中心（passive）。
 */
const ALERT_TIERS: Record<
  PushAlertState,
  { interruptionLevel: "time-sensitive" | "active" | "passive"; priority: "high" | "normal" }
> = {
  blocked: { interruptionLevel: "time-sensitive", priority: "high" },
  error: { interruptionLevel: "active", priority: "high" },
  done: { interruptionLevel: "passive", priority: "normal" },
};

function referenceKey({ environmentId, coreId, address }: TerminalReference) {
  return [environmentId, coreId, address];
}

function sameReference(a: TerminalReference, b: TerminalReference) {
  return referenceKey(a).join("\n") === referenceKey(b).join("\n");
}

function requestKey({ reference, createdAt, turn }: InboxRequest) {
  return JSON.stringify([...referenceKey(reference), createdAt, turn]);
}

/**
 * 同一请求的不透明替换键（iOS `apns-collapse-id` 不超过 64 字节，也作 Android 通知 tag）：
 * 原提醒、稍后提醒的补推和「已在别处处理」共用一个，后到的替换先到的。
 */
function collapseOf(request: InboxRequest) {
  return createHash("sha256").update(requestKey(request)).digest("base64url").slice(0, 32);
}

/** 请求核对成这几种结果时，撤回已送达的提醒。 */
const WITHDRAWN: ReadonlySet<InboxResolution["status"]> = new Set([
  "handled",
  "superseded",
  "terminal_unavailable",
]);

/** 同一终端的提醒共用的不透明归组标识（不暴露地址）。 */
function threadOf(reference: TerminalReference) {
  return createHash("sha256")
    .update(JSON.stringify(referenceKey(reference)))
    .digest("base64url")
    .slice(0, 22);
}

interface Alert {
  state: PushAlertState;
  /** 去重键：blocked 按请求身份，error / done 按「终端 × turn × 状态」。 */
  key: string;
  /** 点开提醒时核对的对象：blocked 是请求，其余是终端。 */
  target: InboxRequest | { terminal: TerminalReference };
}

function baseAlert(entry: InboxEntry): Alert | undefined {
  if (entry.state === "blocked") {
    // 身份不全的 blocked 无法核对，不推送。
    if (!entry.request) return;
    return { state: "blocked", key: requestKey(entry.request), target: entry.request };
  }
  if (entry.state === "error" || entry.state === "done") {
    return {
      state: entry.state,
      key: JSON.stringify([...referenceKey(entry.reference), entry.turn, entry.state]),
      target: { terminal: entry.reference },
    };
  }
}

/**
 * 点开提醒时的核对：blocked 核对请求是否仍有效；出错 / 已完成没有可「处理」的请求，
 * 终端还 live 就是当前的，直接进终端。
 */
export function resolveAlert(
  target: InboxRequest | TerminalReference,
  resolve: (target: InboxRequest | TerminalReference) => InboxResolution,
): InboxResolution {
  const resolution = resolve(target);
  if ("reference" in target || resolution.status !== "handled") return resolution;
  return { status: "current", reference: target };
}

/** 稍后提醒到点后补推的那一条：去重键带上到点时间，每台设备只补一次。 */
function reminderKey(key: string, remindedAt: number) {
  return JSON.stringify([key, "remind", remindedAt]);
}

/**
 * 条目这一刻要推的提醒（按 Inbox 标记过滤）：静音、已读、稍后提醒中的都不推；
 * 稍后提醒到点且请求仍有效时，除原提醒外再补推一次。
 */
function alertsOf(entry: InboxEntry): Alert[] {
  const { mark } = entry;
  if (mark.muted || mark.read || mark.snoozedUntil !== null) return [];
  const alert = baseAlert(entry);
  if (!alert) return [];
  return mark.remindedAt === null
    ? [alert]
    : [alert, { ...alert, key: reminderKey(alert.key, mark.remindedAt) }];
}

const encoder = new TextEncoder();

function byteLength(content: PushContent) {
  return encoder.encode(JSON.stringify(content)).length;
}

/** 按 UTF-16 码元截短，不切开代理对。 */
function shorten(text: string, length: number) {
  const cut = text.slice(0, Math.max(length, 0));
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/**
 * 让密封后的内容不超过上限：先从最早的一行起丢掉末尾几行，仍然超就截短问题文本，最后截短标题。
 */
export function fitPushContent(
  content: PushContent,
  maxBytes: number = MAX_PUSH_PLAINTEXT_BYTES,
): PushContent {
  const fitted = { ...content, tail: [...content.tail] };
  while (byteLength(fitted) > maxBytes && fitted.tail.length) fitted.tail.shift();
  for (const field of ["message", "title"] as const) {
    let excess = byteLength(fitted) - maxBytes;
    for (let text = fitted[field]; excess > 0 && text; text = fitted[field]) {
      // 每个码元最多 3 字节（JSON 转义另计），按超出量估算再逐步收紧；多减 1 给省略号留位。
      const kept = shorten(text, text.length - Math.ceil(excess / 3) - 1);
      if (field === "message") fitted.message = kept ? kept + "…" : null;
      else fitted.title = kept ? kept + "…" : "";
      excess = byteLength(fitted) - maxBytes;
    }
  }
  return fitted;
}

/** AES-256-GCM 密封：iv | 密文 | tag，base64。 */
function sealWith(key: string, associatedData: string, plaintext: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "base64"), iv);
  cipher.setAAD(Buffer.from(associatedData));
  return Buffer.concat([
    iv,
    cipher.update(plaintext, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64");
}

function seal(registration: PushRegistration, content: PushContent) {
  const sealed = sealWith(
    registration.encryptionKey,
    pushAssociatedData(registration.registration),
    JSON.stringify(content),
  );
  return { registration: registration.registration, sealed };
}

/** 实时活动最前一条的明文上限：密封后的 base64 不超过 MAX_SEALED_FRONT_LENGTH。 */
const MAX_FRONT_PLAINTEXT_BYTES = (MAX_SEALED_FRONT_LENGTH / 4) * 3 - SEAL_OVERHEAD_BYTES;

/** 让最前一条放得进实时活动：先截短问题，再截短标题。 */
export function fitLiveActivityFront(
  front: LiveActivityFront,
  maxBytes: number = MAX_FRONT_PLAINTEXT_BYTES,
): LiveActivityFront {
  const fitted = { ...front };
  const size = () => encoder.encode(JSON.stringify(fitted)).length;
  for (const field of ["message", "title"] as const) {
    for (let text = fitted[field], excess = size() - maxBytes; excess > 0 && text;) {
      const kept = shorten(text, text.length - Math.ceil(excess / 3) - 1);
      if (field === "message") fitted.message = kept ? kept + "…" : null;
      else fitted.title = kept ? kept + "…" : "";
      text = fitted[field];
      excess = size() - maxBytes;
    }
  }
  return fitted;
}

/** 电脑本地时区的日期：「今天完成」按它跨零点清零。 */
function localDay(now: number) {
  const date = new Date(now);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function nextMidnight(now: number) {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
}

/**
 * Expo Push 消息。iOS 发占位文案并带 `mutableContent`，由 Notification Service Extension 解密后改写；
 * Android 发只有 data 的消息，App 在显示前解密。可见字段里没有标题、问题或终端内容。
 */
export function pushMessage(
  recipient: { token: string; platform: PushPlatform },
  envelope: { registration: string; sealed: string },
  content: Pick<PushContent, "state" | "collapse">,
  badge: number,
): { to: string } & SealedPushMessage {
  // 「已在别处处理」安静地替换原通知（passive），但必须高优先级：APNs priority 5 会被 iOS 延后甚至丢弃，
  // 锁屏上的原通知就一直留着（SIGO-80 真机实测；priority 10 + passive 原地替换）。
  const tier =
    content.state === "handled"
      ? ({ interruptionLevel: "passive", priority: "high" } as const)
      : ALERT_TIERS[content.state];
  const common = {
    to: recipient.token,
    ttl: PUSH_TTL_SECONDS,
    priority: tier.priority,
    data: envelope,
  };
  // Android 是 data 消息，替换靠 App 解密后用 `collapse` 作 tag，Expo 的 tag 字段不起作用。
  if (recipient.platform === "android") return common;
  return {
    ...common,
    title: PUSH_PLACEHOLDER.title,
    body: PUSH_PLACEHOLDER.body,
    mutableContent: true,
    interruptionLevel: tier.interruptionLevel,
    badge,
    ...(content.state === "blocked" && { categoryId: PUSH_REQUEST_CATEGORY }),
    ...(content.collapse && { collapseId: content.collapse }),
  };
}

/**
 * 推送登记跟随设备撤销删除：Access 在撤销事务里附加 `notifications.sqlite` 删除这台设备的登记，
 * 未送达的推送随外键级联删除（与 `Notifications.revoke` 同语义）。
 */
export const PUSH_REGISTRATION_CASCADE = {
  name: "notifications",
  file: "notifications.sqlite",
  table: "registrations",
  column: "device",
} as const;

export class Notifications {
  readonly #db: DatabaseSync;
  /** 上次成功报给网关的实时活动内容（不落盘）：相同就只按心跳重报。 */
  #liveActivity: { service: string; signature: string; at: number } | undefined;
  readonly #provider: URL;
  readonly #accessToken: string | undefined;
  readonly #gateway: PushGatewayClient | undefined;
  /** 登录自建服务的手机附来的官方网关凭据；直连 Expo 时不用。 */
  readonly #credentials: GatewayCredentials | undefined;
  /** 唤醒推送循环：投影变化、新登记、设备撤销或还有未发完的投递。 */
  #wake = new AbortController();
  /** 经初始/重连/missed 快照恢复同步到的历史状态基线：绝不当成新提醒重发（SIGO-261）。 */
  readonly #snapshotBaseline = new Set<string>();
  /** 经实时 `origin === "event"` 确认的新条目键，防止异步发送前插队的 snapshot 将其吞入基线。 */
  readonly #confirmedEventKeys = new Set<string>();

  constructor(directory: string, options: NotificationsOptions = {}) {
    this.#accessToken = options.expoAccessToken;
    this.#gateway = options.gateway && new PushGatewayClient(options.gateway);
    this.#provider = new URL(options.expoOrigin ?? "https://exp.host");
    if (
      this.#provider.origin !== "https://exp.host" &&
      !(this.#provider.protocol === "http:" && this.#provider.hostname === "127.0.0.1")
    )
      throw new Error("Invalid Expo Push origin.");
    this.#db = new DatabaseSync(join(directory, "notifications.sqlite"));
    this.#db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS registrations (
        device TEXT PRIMARY KEY, registration TEXT NOT NULL, key TEXT NOT NULL, token TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS deliveries (
        id TEXT PRIMARY KEY, device TEXT NOT NULL REFERENCES registrations(device) ON DELETE CASCADE,
        request_key TEXT NOT NULL, request TEXT NOT NULL, state TEXT NOT NULL,
        ticket TEXT, receipt_due INTEGER, sent_to TEXT NOT NULL, sent_at INTEGER NOT NULL,
        read_at INTEGER, handled_at INTEGER,
        UNIQUE (device, request_key)
      );
    `);
    // SIGO-76 新增的列：登记平台与时间、投递的提醒状态。
    // 旧登记不知道平台：记为 unknown，不再推送，直到手机重新登记；
    // 登记时间按迁移时刻补齐，升级前就有的出错 / 已完成不补推；旧投递都是 blocked。
    this.#addColumn("registrations", "platform", "TEXT NOT NULL DEFAULT 'unknown'");
    if (this.#addColumn("registrations", "registered_at", "INTEGER NOT NULL DEFAULT 0"))
      this.#db.prepare("UPDATE registrations SET registered_at = ?").run(Date.now());
    this.#addColumn("deliveries", "alert", "TEXT NOT NULL DEFAULT 'blocked'");
    // SIGO-80：请求被别处处理后，已送达的通知替换成「已在别处处理」的时间（每条只替换一次）。
    this.#addColumn("deliveries", "replaced_at", "INTEGER");
    // SIGO-81：投递经哪条路发出（空串为直连 Expo，否则是网关服务的 origin），回执按同一条路查。
    this.#addColumn("deliveries", "via", "TEXT NOT NULL DEFAULT ''");
    // 已同步到网关的设备登记（不随设备撤销级联删除：留着才知道要去网关删哪台设备）。
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS gateway_registrations (
        device TEXT PRIMARY KEY, service TEXT NOT NULL, token TEXT NOT NULL, platform TEXT NOT NULL
      );
    `);
    // SIGO-82：手机给实时活动的展示密钥（随登记级联删除），以及今天进入过 done 的 turn
    //（只存不透明键，按天清掉，数行数就是「今天完成」）。
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS live_activity_keys (
        device TEXT PRIMARY KEY REFERENCES registrations(device) ON DELETE CASCADE,
        installation TEXT NOT NULL, key TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS done_turns (
        day TEXT NOT NULL, turn TEXT NOT NULL, PRIMARY KEY (day, turn)
      );
    `);
    // SIGO-83：官方网关签发的推送凭据。
    this.#credentials = this.#gateway && new GatewayCredentials(this.#db, this.#gateway);
    // SIGO-93：「完成 · 只在离开电脑时提醒」。旧登记没有这项偏好，按默认开（1）处理。
    this.#addColumn("registrations", "done_only_when_away", "INTEGER NOT NULL DEFAULT 1");
  }

  /** 列不存在时补上，返回是否新加了列。 */
  #addColumn(table: string, column: string, definition: string): boolean {
    const columns = this.#db.prepare(`PRAGMA table_info(${table})`).all();
    if (columns.some(({ name }) => name === column)) return false;
    this.#db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    return true;
  }

  register(device: string, registration: PushRegistrationForGatewayInput): void {
    this.#db
      .prepare(
        `
      INSERT INTO registrations (device, registration, key, token, platform, registered_at,
        done_only_when_away)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(device) DO UPDATE SET registration=excluded.registration, key=excluded.key,
        token=excluded.token, platform=excluded.platform,
        done_only_when_away=excluded.done_only_when_away,
        registered_at=CASE WHEN registered_at = 0 THEN excluded.registered_at ELSE registered_at END
    `,
      )
      .run(
        device,
        registration.registration,
        registration.encryptionKey,
        registration.token,
        registration.platform,
        Date.now(),
        (registration.doneOnlyWhenAway ?? true) ? 1 : 0,
      );
    if (registration.liveActivity)
      this.#db
        .prepare(
          `INSERT INTO live_activity_keys (device, installation, key) VALUES (?, ?, ?)
           ON CONFLICT(device) DO UPDATE SET installation=excluded.installation, key=excluded.key`,
        )
        .run(device, registration.liveActivity.installation, registration.liveActivity.displayKey);
    else this.#db.prepare("DELETE FROM live_activity_keys WHERE device = ?").run(device);
    this.#credentials?.remember(device, registration.registration, registration.gatewayCredential);
    this.#wake.abort();
  }

  revoke(device: string): void {
    this.#db.prepare("DELETE FROM registrations WHERE device = ?").run(device);
    this.#wake.abort();
  }

  /** 设备信任有变（例如 Access 撤销了设备）：唤醒推送循环，把网关登记同步过去。 */
  sync(): void {
    this.#wake.abort();
  }

  /** 提醒对应的核对对象：blocked 是请求身份，出错和已完成是终端；核对用 {@link resolveAlert}。 */
  open(device: string, deliveryId: string): InboxRequest | TerminalReference | undefined {
    const stored = this.#db
      .prepare("SELECT request FROM deliveries WHERE id = ? AND device = ?")
      .get(deliveryId, device);
    if (typeof stored?.request !== "string") return;
    const target: unknown = JSON.parse(stored.request);
    if (typeof target === "object" && target && "terminal" in target)
      return terminalReferenceSchema.parse(target.terminal);
    return inboxRequestSchema.parse(target);
  }

  recordRead(
    device: string,
    deliveryId: string,
    resolution: InboxResolution,
  ): {
    state: "unknown" | "pending" | "submitted" | "provider_accepted" | "failed" | "suppressed";
    readAt: number | null;
    handledAt: number | null;
  } {
    const now = Date.now();
    this.#db
      .prepare(
        `
      UPDATE deliveries
      SET read_at = COALESCE(read_at, ?),
        handled_at = CASE WHEN alert = 'blocked' THEN COALESCE(handled_at, ?) ELSE handled_at END
      WHERE id = ? AND device = ?
    `,
      )
      .run(now, resolution.status === "handled" ? now : null, deliveryId, device);
    return deliverySchema.parse(
      this.#db
        .prepare(
          "SELECT state, read_at AS readAt, handled_at AS handledAt FROM deliveries WHERE id = ? AND device = ?",
        )
        .get(deliveryId, device),
    );
  }

  /**
   * 这台设备经快速回复（含锁屏动作）答复了这项请求：它收到的那几条提醒都算已读，
   * 请求随后变为已处理时也不再给这台设备发「已在别处处理」。
   */
  recordReplied(device: string, request: InboxRequest): void {
    const key = requestKey(request);
    const rows = this.#db
      .prepare(
        "SELECT id, request FROM deliveries WHERE device = ? AND alert = 'blocked' AND read_at IS NULL",
      )
      .all(device);
    const update = this.#db.prepare("UPDATE deliveries SET read_at = ? WHERE id = ?");
    const now = Date.now();
    for (const { id, request: stored } of rows) {
      if (typeof id !== "string" || typeof stored !== "string") continue;
      if (requestKey(inboxRequestSchema.parse(JSON.parse(stored))) === key) update.run(now, id);
    }
  }

  /**
   * 推送循环：投影每次变化、设备新登记时各跑一轮，对可核对的等你处理、出错和已完成推送；
   * 不轮询 core。回执按 Expo 给的到期时间唤醒查询。
   */
  async run(
    source: InboxSource,
    trustedDeviceIds: () => readonly string[],
    context: PushContext,
    signal: AbortSignal,
  ): Promise<void> {
    // 上次进程在收到 Expo 回执前退出时，发送结果未知，保留去重记录。
    this.#db.prepare("UPDATE deliveries SET state = 'unknown' WHERE state = 'pending'").run();
    // 同步捕获初始与后续每次快照/missed 恢复的已知状态基线，以及实时 event 确认的新条目，
    // 防止同 tick 紧跟的 event 误发历史提醒，或异步发送前插队的 snapshot 吞掉实时新提醒。
    this.#syncProjectionBaseline(source.current());
    const unsubscribe = source.subscribe(() => {
      this.#syncProjectionBaseline(source.current());
      this.#wake.abort();
    });
    try {
      while (!signal.aborted) {
        const wake = (this.#wake = new AbortController()).signal;
        let more = false;
        try {
          more = await this.#pass(source, trustedDeviceIds, context, signal);
        } catch {
          // 推送服务暂时不可用；下次投影变化或回执到期时重试。
        }
        if (!more && !signal.aborted) await this.#sleep(signal, wake);
      }
    } finally {
      unsubscribe();
      await this.#retireLiveActivity();
    }
  }

  async #pass(
    source: InboxSource,
    trustedDeviceIds: () => readonly string[],
    context: PushContext,
    signal: AbortSignal,
  ): Promise<boolean> {
    const trusted = new Set(trustedDeviceIds());
    const devices = this.#db.prepare("SELECT device FROM registrations").all();
    for (const { device } of devices) {
      if (typeof device === "string" && !trusted.has(device))
        this.#db.prepare("DELETE FROM registrations WHERE device = ?").run(device);
    }
    await this.#syncGateway(trusted, signal);
    await this.#credentials?.sync((device) => {
      if (!trusted.has(device)) return;
      const row = this.#db
        .prepare("SELECT registration FROM registrations WHERE device = ? AND token <> ''")
        .get(device);
      return typeof row?.registration === "string" ? row.registration : undefined;
    }, signal);
    await this.#reportLiveActivity(source, trusted, signal).catch(() => {
      // 网关暂时不可用：下一轮重报。
      this.#liveActivity = undefined;
    });
    if (!devices.some(({ device }) => typeof device === "string" && trusted.has(device)))
      return false;
    await this.#checkReceipts(signal);
    const projected = source.current();
    if (!projected) return false;
    this.#syncProjectionBaseline(projected);
    this.#recordHandled((request) => projected.resolve(request));
    await this.#withdrawHandled(
      projected.inbox.entries,
      (request) => projected.resolve(request),
      trustedDeviceIds,
      signal,
    );
    return this.#sendPending(projected.inbox.entries, trustedDeviceIds, context, signal);
  }

  /** 等到被唤醒，或最早一条待查回执到期。 */
  #sleep(signal: AbortSignal, wake: AbortSignal): Promise<void> {
    const due = this.#db
      .prepare(
        "SELECT MIN(receipt_due) AS due FROM deliveries WHERE state = 'submitted' AND sent_at > ?",
      )
      .get(Date.now() - PUSH_TTL_SECONDS * 1000);
    const receipt = typeof due?.due === "number" ? due.due : undefined;
    // 实时活动：跨零点清零「今天完成」，并按心跳重报。
    const heartbeats = [
      this.#liveActivity && this.#liveActivity.at + LIVE_ACTIVITY_HEARTBEAT_MS,
      this.#credentials?.nextHeartbeat(),
    ].filter((at) => at !== undefined);
    const liveActivity = heartbeats.length
      ? Math.min(...heartbeats, nextMidnight(Date.now()))
      : undefined;
    const at =
      receipt === undefined
        ? liveActivity
        : liveActivity === undefined
          ? receipt
          : Math.min(receipt, liveActivity);
    return new Promise<void>((resolve) => {
      const timer =
        at === undefined
          ? undefined
          : setTimeout(done, Math.max(at - Date.now(), RECEIPT_MIN_WAIT_MS));
      function done() {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        wake.removeEventListener("abort", done);
        resolve();
      }
      if (signal.aborted || wake.aborted) return done();
      signal.addEventListener("abort", done, { once: true });
      wake.addEventListener("abort", done, { once: true });
    });
  }

  /**
   * 把这台电脑此刻的实时活动计数报给网关：等你处理（不含稍后提醒中的）、进行中、今天完成，静音的终端不计；
   * 最前一条等你处理用每台登记了展示密钥的手机各密封一份。内容没变时只按心跳重报。
   */
  async #reportLiveActivity(
    source: InboxSource,
    trusted: ReadonlySet<string>,
    signal: AbortSignal,
  ) {
    const gateway = this.#gateway;
    const service = gateway?.service();
    const projected = source.current();
    if (!gateway || !projected) return;
    const now = Date.now();
    const entries = projected.inbox.entries.filter(({ mark }) => !mark.muted);
    const today = localDay(now);
    this.#db.prepare("DELETE FROM done_turns WHERE day <> ?").run(today);
    const done = this.#db.prepare("INSERT OR IGNORE INTO done_turns (day, turn) VALUES (?, ?)");
    for (const entry of entries)
      if (entry.state === "done")
        done.run(
          today,
          createHash("sha256")
            .update(JSON.stringify([...referenceKey(entry.reference), entry.createdAt, entry.turn]))
            .digest("base64url")
            .slice(0, 22),
        );
    const doneToday = this.#db
      .prepare("SELECT COUNT(*) AS count FROM done_turns WHERE day = ?")
      .get(today)?.count;
    const waiting = entries
      .filter(({ group, mark }) => group === "attention" && mark.snoozedUntil === null)
      .toSorted(compareInboxEntries);
    const counts = {
      waiting: Math.min(waiting.length, 9999),
      working: Math.min(entries.filter(({ group }) => group === "active").length, 9999),
      doneToday: Math.min(typeof doneToday === "number" ? doneToday : 0, 9999),
    };
    const first = waiting[0];
    const front = first && fitLiveActivityFront({ title: first.title, message: first.message });
    const keys = this.#db
      .prepare(
        `SELECT k.device, k.installation, k.key, r.registration FROM live_activity_keys k
         JOIN registrations r ON r.device = k.device ORDER BY k.device`,
      )
      .all()
      .map((row) =>
        z
          .object({
            device: z.string(),
            installation: z.uuid(),
            key: z.string(),
            registration: z.string(),
          })
          .parse(row),
      )
      .filter(({ device }) => trusted.has(device))
      .slice(0, MAX_LIVE_ACTIVITY_INSTALLATIONS);
    const report = (only?: string): LiveActivityReport => ({
      counts,
      front: front
        ? {
            since: first.since ?? 0,
            sealed: Object.fromEntries(
              keys
                .filter(({ installation }) => only === undefined || installation === only)
                .map(({ installation, key }) => [
                  installation,
                  sealWith(key, liveActivityAssociatedData(installation), JSON.stringify(front)),
                ]),
            ),
          }
        : null,
    });
    // 经凭据的手机各报一份，只带它自己的密文（SIGO-83）。
    await this.#credentials?.reportLiveActivity(
      keys,
      report,
      JSON.stringify([counts, first?.since, front]),
      signal,
    );
    if (!service) return;
    const signature = JSON.stringify([counts, first?.since, front, keys]);
    const reported = this.#liveActivity;
    if (
      reported?.service === service.origin &&
      reported.signature === signature &&
      now - reported.at < LIVE_ACTIVITY_HEARTBEAT_MS
    )
      return;
    const reply = await gateway.request(
      service,
      "PUT",
      pushGatewayPath(gateway.environmentId, "live-activity"),
      report(),
      signal,
    );
    this.#liveActivity =
      reply.kind === "ok" ? { service: service.origin, signature, at: now } : undefined;
  }

  /** 推送循环停下（Companion 退出）时，从网关撤掉这台电脑的计数。尽力而为，过期也会被网关忽略。 */
  async #retireLiveActivity() {
    await this.#credentials?.retireLiveActivity();
    const gateway = this.#gateway;
    const reported = this.#liveActivity;
    if (!gateway || !reported) return;
    this.#liveActivity = undefined;
    await gateway
      .request(
        new URL(reported.service),
        "DELETE",
        pushGatewayPath(gateway.environmentId, "live-activity"),
        undefined,
        AbortSignal.timeout(2000),
      )
      .catch(() => undefined);
  }

  #recordHandled(resolve: (request: InboxRequest) => InboxResolution) {
    const rows = this.#db
      .prepare(
        `
      SELECT id, request FROM deliveries WHERE alert = 'blocked' AND handled_at IS NULL AND sent_at > ?
    `,
      )
      .all(Date.now() - PUSH_TTL_SECONDS * 1000);
    const update = this.#db.prepare("UPDATE deliveries SET handled_at = ? WHERE id = ?");
    const now = Date.now();
    for (const { id, request } of rows) {
      if (typeof id !== "string" || typeof request !== "string") continue;
      if (resolve(inboxRequestSchema.parse(JSON.parse(request))).status === "handled")
        update.run(now, id);
    }
  }

  /**
   * 撤回：请求已被别处处理（或被新请求替代、终端已结束），而这台设备还没读过的提醒，用同一个替换键
   * 再发一条「已在别处处理」，把锁屏上的原通知换掉。只尽力一次；App 打开时的对账清理和点开时的核对
   * 才是保证。core 暂时不可用或无法核对时不撤回。
   */
  async #withdrawHandled(
    entries: TerminalInbox["entries"],
    resolve: (request: InboxRequest) => InboxResolution,
    trustedDeviceIds: () => readonly string[],
    signal: AbortSignal,
  ) {
    const trusted = new Set(trustedDeviceIds());
    const rows = this.#db
      .prepare(
        `SELECT d.id, d.device, d.request, r.registration, r.key AS encryptionKey, r.token,
           r.platform, r.registered_at AS registeredAt, r.done_only_when_away AS doneOnlyWhenAway
         FROM deliveries d JOIN registrations r ON r.device = d.device
         WHERE d.alert = 'blocked' AND d.read_at IS NULL
           AND d.replaced_at IS NULL AND d.state IN ('submitted', 'provider_accepted', 'unknown')
           AND d.sent_at > ? AND r.token <> '' AND r.platform IN ('ios', 'android')`,
      )
      .all(Date.now() - PUSH_TTL_SECONDS * 1000);
    if (!rows.length) return;
    const replaced = this.#db.prepare("UPDATE deliveries SET replaced_at = ? WHERE id = ?");
    const badges = this.#badges(entries);
    /** 同一请求的原提醒和补推共用替换键：每台设备每个请求只发一条。 */
    const sent = new Set<string>();
    const sending: Promise<void>[] = [];
    for (const row of rows) {
      signal.throwIfAborted();
      const { id, request: stored } = row;
      if (typeof id !== "string" || typeof stored !== "string") continue;
      const request = inboxRequestSchema.parse(JSON.parse(stored));
      if (!WITHDRAWN.has(resolve(request).status)) continue;
      replaced.run(Date.now(), id);
      const recipient = recipientSchema.parse(row);
      if (!trusted.has(recipient.device)) continue;
      const collapse = collapseOf(request);
      if (sent.has(`${recipient.device}\n${collapse}`)) continue;
      sent.add(`${recipient.device}\n${collapse}`);
      const terminal = entries.find(({ reference }) => sameReference(reference, request.reference));
      const content: PushContent = fitPushContent({
        deliveryId: id,
        state: "handled",
        title: terminal?.title ?? PUSH_PLACEHOLDER.title,
        message: null,
        tail: [],
        thread: threadOf(request.reference),
        request,
        collapse,
      });
      // 网关的转发记录按转发 id 去重，撤回与原提醒是两次转发，用新的 id。
      sending.push(
        this.#deliver(
          recipient,
          pushMessage(recipient, seal(recipient, content), content, badges(recipient.device)),
          randomUUID(),
          signal,
        ).then(
          () => undefined,
          () => undefined,
        ),
      );
    }
    await Promise.all(sending);
  }

  async #sendPending(
    entries: TerminalInbox["entries"],
    trustedDeviceIds: () => readonly string[],
    context: PushContext,
    signal: AbortSignal,
  ): Promise<boolean> {
    const trusted = new Set(trustedDeviceIds());
    const recipients = this.#db
      .prepare(
        `SELECT device, registration, key AS encryptionKey, token, platform, registered_at AS registeredAt,
           done_only_when_away AS doneOnlyWhenAway
         FROM registrations WHERE token <> '' AND platform IN ('ios', 'android')`,
      )
      .all()
      .map((row) => recipientSchema.parse(row))
      .filter(({ device }) => trusted.has(device));
    const reserve = this.#db.prepare(`
      INSERT OR IGNORE INTO deliveries (id, device, request_key, request, state, sent_to, sent_at, alert, read_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const sending: Promise<void>[] = [];
    const badges = this.#badges(entries);
    for (const entry of entries) {
      for (const alert of alertsOf(entry)) {
        signal.throwIfAborted();
        if (this.#snapshotBaseline.has(alert.key)) continue;
        // 有设备正在前台看这个终端：只记去重、视为已读，不推送；查看结束后新的提醒照常推送。
        const viewing = context.viewing(entry.reference);
        // 电脑有人在用时，登记了「只在离开电脑时提醒」的设备不收已完成：同样只记去重，之后离开也不补推。
        const present = alert.state === "done" && !context.away();
        const now = Date.now();
        const due: { recipient: Recipient; id: string }[] = [];
        for (const recipient of recipients) {
          // 出错和已完成只提醒登记之后发生的，避免首次登记时把旧结果全推一遍。
          if (alert.state !== "blocked" && (entry.since ?? 0) < recipient.registeredAt) continue;
          const quiet = viewing || (present && recipient.doneOnlyWhenAway);
          const id = randomUUID();
          const reserved = reserve.run(
            id,
            recipient.device,
            alert.key,
            JSON.stringify(alert.target),
            quiet ? "suppressed" : "pending",
            recipient.token,
            now,
            alert.state,
            viewing ? now : null,
          ).changes;
          if (reserved && !quiet) due.push({ recipient, id });
        }
        // 已写入 deliveries 去重表后即可释放实时确认标记，交由持久化去重表接管。
        if (recipients.length > 0) {
          this.#confirmedEventKeys.delete(alert.key);
        }
        if (!due.length) continue;
        const tail = await context.tail(entry.reference, TAIL_LINES, signal).catch(() => []);
        for (const { recipient, id } of due) {
          const request = "createdAt" in alert.target ? alert.target : null;
          const content = fitPushContent({
            deliveryId: id,
            state: alert.state,
            title: entry.title,
            message: entry.message,
            tail,
            thread: threadOf(entry.reference),
            request,
            collapse: request && collapseOf(request),
          });
          sending.push(this.#send(recipient, id, content, badges, signal));
        }
        if (sending.length >= 20) {
          await Promise.all(sending);
          return true;
        }
      }
    }
    await Promise.all(sending);
    return false;
  }

  /**
   * 每台设备的角标：仍在等你处理、没被环境标成已读 / 静音 / 稍后提醒，且推给这台设备后它还没读过的请求数。
   * 前台查看时没推的（suppressed）不算；在投递之后才算，所以要在发送时（投递已落库）现算。
   */
  #badges(entries: TerminalInbox["entries"]): (device: string) => number {
    const keys = new Map<string, string[]>();
    for (const entry of entries) {
      const { mark } = entry;
      if (entry.state !== "blocked" || mark.read || mark.muted || mark.snoozedUntil !== null)
        continue;
      const alert = baseAlert(entry);
      if (!alert) continue;
      const own = [alert.key];
      if (mark.remindedAt !== null) own.push(reminderKey(alert.key, mark.remindedAt));
      keys.set(alert.key, own);
    }
    const unread = this.#db.prepare(
      `SELECT request_key AS key FROM deliveries
       WHERE device = ? AND alert = 'blocked' AND state <> 'suppressed'
         AND read_at IS NULL AND handled_at IS NULL AND sent_at > ?`,
    );
    return (device) => {
      const delivered = new Set(
        unread
          .all(device, Date.now() - PUSH_TTL_SECONDS * 1000)
          .map(({ key }) => (typeof key === "string" ? key : "")),
      );
      return [...keys.values()].filter((own) => own.some((key) => delivered.has(key))).length;
    };
  }

  async #send(
    recipient: Recipient,
    id: string,
    content: PushContent,
    badges: (device: string) => number,
    signal: AbortSignal,
  ) {
    const update = this.#db.prepare(
      "UPDATE deliveries SET state = ?, ticket = ?, receipt_due = ?, via = ? WHERE id = ?",
    );
    try {
      const message = pushMessage(
        recipient,
        seal(recipient, content),
        content,
        badges(recipient.device),
      );
      const sent = await this.#deliver(recipient, message, id, signal);
      const { data: ticket } = z.object({ data: ticketSchema }).parse(sent.body);
      if (ticket.status === "ok" && ticket.id)
        update.run("submitted", ticket.id, Date.now(), sent.via, id);
      else {
        update.run("failed", null, null, sent.via, id);
        if (ticket.details?.error === "DeviceNotRegistered")
          this.#removeToken(recipient.device, recipient.token);
      }
    } catch {
      update.run("unknown", null, null, "", id);
    }
  }

  async #checkReceipts(signal: AbortSignal) {
    const now = Date.now();
    const deliveries = this.#db
      .prepare(
        `
      SELECT id, device, ticket, sent_to AS token, via
      FROM deliveries
      WHERE state = 'submitted' AND sent_at > ? AND receipt_due <= ?
      ORDER BY receipt_due LIMIT 1000
    `,
      )
      .all(now - PUSH_TTL_SECONDS * 1000, now)
      .map((row) => receiptRequestSchema.parse(row));
    if (!deliveries.length) return;
    const postpone = this.#db.prepare("UPDATE deliveries SET receipt_due = ? WHERE id = ?");
    for (const { id } of deliveries) postpone.run(now + RECEIPT_RETRY_MS, id);
    // 回执按投递发出的那条路查：直连的问 Expo，经网关的问同一个网关；换了服务就查不到，到期作罢。
    // 经凭据的再按设备分：每台设备用自己的凭据查。
    const routes = new Map<string, typeof deliveries>();
    for (const delivery of deliveries) {
      const key = delivery.via.startsWith(CREDENTIAL_VIA_PREFIX)
        ? `${delivery.via}\n${delivery.device}`
        : delivery.via;
      routes.set(key, [...(routes.get(key) ?? []), delivery]);
    }
    const update = this.#db.prepare("UPDATE deliveries SET state = ? WHERE id = ?");
    for (const [via, group] of routes) {
      try {
        const ids = group.map(({ ticket }) => ticket);
        const body = via.startsWith(CREDENTIAL_VIA_PREFIX)
          ? await this.#credentialReceipts(via, group[0]?.device, ids, signal)
          : via
            ? await this.#gatewayReceipts(via, ids, signal)
            : await this.#expo("getReceipts", { ids }, signal);
        if (body === undefined) continue;
        const { data } = z.object({ data: z.record(z.string(), ticketSchema) }).parse(body);
        for (const { id, device, ticket, token } of group) {
          const receipt = data[ticket];
          if (!receipt) continue;
          update.run(receipt.status === "ok" ? "provider_accepted" : "failed", id);
          if (receipt.details?.error === "DeviceNotRegistered") this.#removeToken(device, token);
        }
      } catch {
        // 回执查询可安全重试。
      }
    }
  }

  /** 经凭据的回执用这台设备此刻的凭据查（换过凭据也查得到同一登记的转发）。 */
  async #credentialReceipts(
    via: string,
    device: string | undefined,
    ids: string[],
    signal: AbortSignal,
  ) {
    const registration = this.#db
      .prepare("SELECT registration FROM registrations WHERE device = ?")
      .get(device ?? "")?.registration;
    const route =
      typeof registration === "string" && device
        ? this.#credentials?.route(device, registration)
        : undefined;
    if (!route || `${CREDENTIAL_VIA_PREFIX}${route.gateway.origin}` !== via.split("\n")[0]) return;
    const reply = await this.#credentials?.receipts(route, ids, signal);
    if (reply?.kind !== "ok") throw new Error("Push gateway receipts failed.");
    return reply.body;
  }

  async #gatewayReceipts(via: string, ids: string[], signal: AbortSignal) {
    const service = this.#gateway?.service();
    if (!this.#gateway || service?.origin !== via) return;
    const reply = await this.#gateway.request(
      service,
      "POST",
      pushGatewayPath(this.#gateway.environmentId, "receipts"),
      { ids },
      signal,
    );
    if (reply.kind !== "ok") throw new Error("Push gateway receipts failed.");
    return reply.body;
  }

  /**
   * 把设备登记同步到网关：受信、有 token 的设备 PUT 到此刻挂着的服务；撤销了、token 失效了，
   * 或登记在别的服务上的，到原服务 DELETE。网络失败的留到下一轮重试。
   */
  async #syncGateway(trusted: ReadonlySet<string>, signal: AbortSignal) {
    const gateway = this.#gateway;
    if (!gateway) return;
    const service = gateway.service();
    const desired = new Map(
      this.#db
        .prepare(
          `SELECT device, token, platform FROM registrations
           WHERE token <> '' AND platform IN ('ios', 'android')`,
        )
        .all()
        .map((row) =>
          z
            .object({ device: z.string(), token: z.string(), platform: z.enum(["ios", "android"]) })
            .parse(row),
        )
        .filter(({ device }) => trusted.has(device))
        .map((row) => [row.device, row] as const),
    );
    const synced = this.#db
      .prepare("SELECT device, service, token, platform FROM gateway_registrations")
      .all()
      .map((row) => gatewayRowSchema.parse(row));
    const forget = this.#db.prepare("DELETE FROM gateway_registrations WHERE device = ?");
    const current = new Set<string>();
    for (const row of synced) {
      const wanted = desired.get(row.device);
      if (wanted && row.service === service?.origin) {
        if (wanted.token === row.token && wanted.platform === row.platform) current.add(row.device);
        continue;
      }
      const reply = await gateway
        .request(
          new URL(row.service),
          "DELETE",
          pushGatewayPath(gateway.environmentId, "registrations", row.device),
          undefined,
          signal,
        )
        .catch(() => undefined);
      // 401：环境已不在那个服务的账号上，网关随 EnvironmentLink 删掉了登记。
      if (reply && (reply.kind !== "error" || reply.status === 401)) forget.run(row.device);
    }
    if (!service) return;
    const remember = this.#db.prepare(`
      INSERT INTO gateway_registrations (device, service, token, platform) VALUES (?, ?, ?, ?)
      ON CONFLICT(device) DO UPDATE SET service=excluded.service, token=excluded.token,
        platform=excluded.platform
    `);
    for (const [device, { token, platform }] of desired) {
      if (current.has(device)) continue;
      const reply = await gateway
        .request(
          service,
          "PUT",
          pushGatewayPath(gateway.environmentId, "registrations", device),
          { token, platform },
          signal,
        )
        .catch(() => undefined);
      if (reply?.kind === "ok") remember.run(device, service.origin, token, platform);
      if (reply?.kind === "unsupported") return;
    }
  }

  /**
   * 发一条 Expo Push 消息：网关上有这台设备（同一服务、同一 token）的登记就交给网关，
   * 否则直连 Expo。返回 Expo 的响应体和实际走的路。
   */
  async #deliver(
    recipient: Recipient,
    message: { to: string },
    forwardId: string,
    signal: AbortSignal,
  ): Promise<{ body: unknown; via: string }> {
    const { to: _to, ...sealed } = message;
    // 登录自建服务的官方 App 附了凭据：交给官方网关。凭据作废或网关是旧版时往下走原来的路。
    const route = this.#credentials?.route(recipient.device, recipient.registration);
    if (route) {
      const reply = await this.#credentials?.send(route, forwardId, sealed, signal);
      if (reply?.kind === "ok")
        return { body: reply.body, via: `${CREDENTIAL_VIA_PREFIX}${route.gateway.origin}` };
      if (reply?.kind === "error" && reply.error !== "invalid_credential")
        throw new Error("Push gateway request failed.");
    }
    const gateway = this.#gateway;
    const service = gateway?.service();
    const synced =
      service &&
      this.#db
        .prepare(
          "SELECT 1 FROM gateway_registrations WHERE device = ? AND service = ? AND token = ?",
        )
        .get(recipient.device, service.origin, recipient.token);
    if (gateway && service && synced) {
      const reply = await gateway.request(
        service,
        "POST",
        pushGatewayPath(gateway.environmentId, "send"),
        { id: forwardId, device: recipient.device, message: sealed },
        signal,
      );
      if (reply.kind === "ok") return { body: reply.body, via: service.origin };
      if (reply.kind === "error") {
        // 网关丢了这台设备的登记：下一轮重新同步。
        if (reply.error === "device_not_registered") {
          this.#db
            .prepare("DELETE FROM gateway_registrations WHERE device = ?")
            .run(recipient.device);
          this.#wake.abort();
        }
        throw new Error("Push gateway request failed.");
      }
    }
    return { body: await this.#expo("send", message, signal), via: "" };
  }

  #removeToken(device: string, token: string) {
    // 保留历史回执，同时让失效 token 停止接收新提醒。
    this.#db
      .prepare("UPDATE registrations SET token = '' WHERE device = ? AND token = ?")
      .run(device, token);
  }

  async #expo(path: "send" | "getReceipts", body: object, signal: AbortSignal): Promise<unknown> {
    const response = await fetch(new URL(`/--/api/v2/push/${path}`, this.#provider), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(this.#accessToken ? { Authorization: `Bearer ${this.#accessToken}` } : {}),
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Expo Push request failed.");
    }
    return response.json();
  }

  #syncProjectionBaseline(
    projected:
      | {
          inbox: TerminalInbox;
          origin?: InboxProjectionOrigin;
        }
      | undefined,
  ): void {
    if (!projected) return;
    const activeBaseKeys = new Set<string>();
    for (const entry of projected.inbox.entries) {
      const alert = baseAlert(entry);
      if (alert) activeBaseKeys.add(alert.key);
    }
    // 清理已消失条目的陈旧基线与确认标记，避免集合持续增长或误吞后续同名新变化。
    for (const key of this.#snapshotBaseline) {
      if (!activeBaseKeys.has(key)) this.#snapshotBaseline.delete(key);
    }
    for (const key of this.#confirmedEventKeys) {
      if (!activeBaseKeys.has(key)) this.#confirmedEventKeys.delete(key);
    }

    if (projected.origin === "event") {
      for (const key of activeBaseKeys) {
        if (!this.#snapshotBaseline.has(key)) {
          this.#confirmedEventKeys.add(key);
        }
      }
      return;
    }
    if (projected.origin === "snapshot" || projected.origin === "missed") {
      for (const key of activeBaseKeys) {
        // 已由实时 event 确认、尚未完成发送的新提醒绝不被后续插队的 snapshot/missed 覆盖进基线。
        if (this.#confirmedEventKeys.has(key)) continue;
        this.#snapshotBaseline.add(key);
      }
    }
  }

  close(): void {
    this.#db.close();
  }
}
