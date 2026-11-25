import { createCipheriv, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  inboxRequestSchema,
  type InboxRequest,
  type InboxResolution,
  type TerminalInbox,
} from "@sigo/terminals/contract";

/** 推送读的 Agent 投影：当前快照与变化通知（由 terminals 的 AgentProjection 提供）。 */
export interface InboxSource {
  current(): { inbox: TerminalInbox; resolve(request: InboxRequest): InboxResolution } | undefined;
  subscribe(listener: () => void): () => void;
}
import { z } from "zod";

import {
  deliverySchema,
  pushAssociatedData,
  pushRegistrationSchema,
  type PushRegistration,
} from "./contract.ts";

const ticketSchema = z.object({
  status: z.enum(["ok", "error"]),
  id: z.string().optional(),
  details: z.object({ error: z.string().optional() }).optional(),
});

const recipientSchema = pushRegistrationSchema.extend({ device: z.string() });
const receiptRequestSchema = z.object({
  id: z.uuid(),
  device: z.string(),
  ticket: z.string(),
  token: z.string(),
});
/** 有待查回执时最短的唤醒间隔。 */
const RECEIPT_MIN_WAIT_MS = 1000;
const PUSH_TTL_SECONDS = 24 * 60 * 60;
const RECEIPT_RETRY_MS = 60_000;

function requestKey({ reference, createdAt, turn }: InboxRequest) {
  return JSON.stringify([
    reference.environmentId,
    reference.coreId,
    reference.address,
    createdAt,
    turn,
  ]);
}

function seal(registration: PushRegistration, deliveryId: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    "aes-256-gcm",
    Buffer.from(registration.encryptionKey, "base64"),
    iv,
  );
  cipher.setAAD(Buffer.from(pushAssociatedData(registration.registration)));
  const sealed = Buffer.concat([
    iv,
    cipher.update(JSON.stringify({ deliveryId }), "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64");
  return { registration: registration.registration, sealed };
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
  readonly #provider: URL;
  /** 唤醒推送循环：投影变化、新登记或还有未发完的投递。 */
  #wake = new AbortController();
  private readonly accessToken: string | undefined;

  constructor(directory: string, origin: string | undefined, accessToken?: string) {
    this.accessToken = accessToken;
    this.#provider = new URL(origin ?? "https://exp.host");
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
  }

  register(device: string, registration: PushRegistration): void {
    this.#db
      .prepare(
        `
      INSERT INTO registrations (device, registration, key, token) VALUES (?, ?, ?, ?)
      ON CONFLICT(device) DO UPDATE SET registration=excluded.registration, key=excluded.key, token=excluded.token
    `,
      )
      .run(device, registration.registration, registration.encryptionKey, registration.token);
    this.#wake.abort();
  }

  revoke(device: string): void {
    this.#db.prepare("DELETE FROM registrations WHERE device = ?").run(device);
  }

  open(
    device: string,
    deliveryId: string,
  ):
    | {
        reference: {
          environmentId: string;
          coreId: string;
          address: string;
        };
        createdAt: number;
        turn: number;
        blockedAt: number;
      }
    | undefined {
    const stored = this.#db
      .prepare("SELECT request FROM deliveries WHERE id = ? AND device = ?")
      .get(deliveryId, device);
    if (typeof stored?.request === "string")
      return inboxRequestSchema.parse(JSON.parse(stored.request));
  }

  recordRead(
    device: string,
    deliveryId: string,
    resolution: InboxResolution,
  ): {
    state: "unknown" | "pending" | "submitted" | "provider_accepted" | "failed";
    readAt: number | null;
    handledAt: number | null;
  } {
    const now = Date.now();
    this.#db
      .prepare(
        `
      UPDATE deliveries
      SET read_at = COALESCE(read_at, ?), handled_at = COALESCE(handled_at, ?)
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
   * 推送循环：投影每次变化、设备新登记时各跑一轮，只对「等你处理」里可核对的请求推送；
   * 不轮询 core。回执按 Expo 给的到期时间唤醒查询。
   */
  async run(
    source: InboxSource,
    trustedDeviceIds: () => readonly string[],
    signal: AbortSignal,
  ): Promise<void> {
    // 上次进程在收到 Expo 回执前退出时，发送结果未知，保留去重记录。
    this.#db.prepare("UPDATE deliveries SET state = 'unknown' WHERE state = 'pending'").run();
    const unsubscribe = source.subscribe(() => this.#wake.abort());
    try {
      while (!signal.aborted) {
        const wake = (this.#wake = new AbortController()).signal;
        let more = false;
        try {
          more = await this.#pass(source, trustedDeviceIds, signal);
        } catch {
          // 推送服务暂时不可用；下次投影变化或回执到期时重试。
        }
        if (!more && !signal.aborted) await this.#sleep(signal, wake);
      }
    } finally {
      unsubscribe();
    }
  }

  async #pass(
    source: InboxSource,
    trustedDeviceIds: () => readonly string[],
    signal: AbortSignal,
  ): Promise<boolean> {
    const trusted = new Set(trustedDeviceIds());
    const devices = this.#db.prepare("SELECT device FROM registrations").all();
    for (const { device } of devices) {
      if (typeof device === "string" && !trusted.has(device)) this.revoke(device);
    }
    if (!devices.some(({ device }) => typeof device === "string" && trusted.has(device)))
      return false;
    await this.#checkReceipts(signal);
    const projected = source.current();
    if (!projected) return false;
    this.#recordHandled((request) => projected.resolve(request));
    return this.#sendPending(projected.inbox.entries, trustedDeviceIds, signal);
  }

  /** 等到被唤醒，或最早一条待查回执到期。 */
  #sleep(signal: AbortSignal, wake: AbortSignal): Promise<void> {
    const due = this.#db
      .prepare(
        "SELECT MIN(receipt_due) AS due FROM deliveries WHERE state = 'submitted' AND sent_at > ?",
      )
      .get(Date.now() - PUSH_TTL_SECONDS * 1000);
    const at = typeof due?.due === "number" ? due.due : undefined;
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

  #recordHandled(resolve: (request: InboxRequest) => InboxResolution) {
    const rows = this.#db
      .prepare(
        `
      SELECT id, request FROM deliveries WHERE handled_at IS NULL AND sent_at > ?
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

  async #sendPending(
    entries: TerminalInbox["entries"],
    trustedDeviceIds: () => readonly string[],
    signal: AbortSignal,
  ): Promise<boolean> {
    const trusted = new Set(trustedDeviceIds());
    const recipients = this.#db
      .prepare(
        "SELECT device, registration, key AS encryptionKey, token FROM registrations WHERE token <> ''",
      )
      .all()
      .map((row) => recipientSchema.parse(row));
    const reserve = this.#db.prepare(`
      INSERT OR IGNORE INTO deliveries (id, device, request_key, request, state, sent_to, sent_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?)
    `);
    const sending: Promise<void>[] = [];
    for (const recipient of recipients) {
      if (!trusted.has(recipient.device)) continue;
      for (const entry of entries) {
        // 只有 blocked 的请求推送；error 不是请求，进行中、已完成、空闲不推送。
        const { request } = entry;
        if (entry.state !== "blocked" || !request) continue;
        signal.throwIfAborted();
        const id = randomUUID();
        if (
          !reserve.run(
            id,
            recipient.device,
            requestKey(request),
            JSON.stringify(request),
            recipient.token,
            Date.now(),
          ).changes
        )
          continue;
        sending.push(this.#send(recipient, id, signal));
        if (sending.length === 20) {
          await Promise.all(sending);
          return true;
        }
      }
    }
    await Promise.all(sending);
    return false;
  }

  async #send(recipient: z.infer<typeof recipientSchema>, id: string, signal: AbortSignal) {
    const update = this.#db.prepare(
      "UPDATE deliveries SET state = ?, ticket = ?, receipt_due = ? WHERE id = ?",
    );
    try {
      const { data: ticket } = z.object({ data: ticketSchema }).parse(
        await this.#post(
          "send",
          {
            to: recipient.token,
            title: "Sigo",
            body: "有待处理事项，打开应用查看。",
            channelId: "inbox",
            ttl: PUSH_TTL_SECONDS,
            data: seal(recipient, id),
          },
          signal,
        ),
      );
      if (ticket.status === "ok" && ticket.id) update.run("submitted", ticket.id, Date.now(), id);
      else {
        update.run("failed", null, null, id);
        if (ticket.details?.error === "DeviceNotRegistered")
          this.#removeToken(recipient.device, recipient.token);
      }
    } catch {
      update.run("unknown", null, null, id);
    }
  }

  async #checkReceipts(signal: AbortSignal) {
    const now = Date.now();
    const deliveries = this.#db
      .prepare(
        `
      SELECT id, device, ticket, sent_to AS token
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
    try {
      const { data } = z
        .object({ data: z.record(z.string(), ticketSchema) })
        .parse(
          await this.#post("getReceipts", { ids: deliveries.map(({ ticket }) => ticket) }, signal),
        );
      const update = this.#db.prepare("UPDATE deliveries SET state = ? WHERE id = ?");
      for (const { id, device, ticket, token } of deliveries) {
        const receipt = data[ticket];
        if (!receipt) continue;
        update.run(receipt.status === "ok" ? "provider_accepted" : "failed", id);
        if (receipt.details?.error === "DeviceNotRegistered") this.#removeToken(device, token);
      }
    } catch {
      // 回执查询可安全重试。
    }
  }

  #removeToken(device: string, token: string) {
    // 保留历史回执，同时让失效 token 停止接收新提醒。
    this.#db
      .prepare("UPDATE registrations SET token = '' WHERE device = ? AND token = ?")
      .run(device, token);
  }

  async #post(path: string, body: object, signal: AbortSignal): Promise<unknown> {
    const response = await fetch(new URL(`/--/api/v2/push/${path}`, this.#provider), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {}),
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

  close(): void {
    this.#db.close();
  }
}
