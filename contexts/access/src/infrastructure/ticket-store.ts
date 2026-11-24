import type { DatabaseSync } from "node:sqlite";

import {
  ADD_DEVICE_TICKET_LIFETIME_MS,
  deviceKindSchema,
  type DeviceLabel,
  type TicketStatus,
} from "../contract.ts";
import { createSession, digest, newToken, transaction } from "./access-database.ts";

// AddDeviceTicket（「添加手机」二维码）：环境本机签发，扫码的设备兑换后直接成为已确认的受信设备。

/** 过期或已兑换的 ticket 再保留一小时，桌面据此显示「已连接」或「已过期」。 */
const TICKET_RETENTION_MS = 60 * 60 * 1000;

export class AddDeviceTickets {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** 签发：只存摘要，5 分钟内有效。顺手清掉过期超过一小时的旧 ticket。 */
  issue(): { ticket: string; expiresAt: number } {
    const ticket = newToken();
    const now = Date.now();
    const expiresAt = now + ADD_DEVICE_TICKET_LIFETIME_MS;
    this.#db
      .prepare("DELETE FROM add_device_tickets WHERE expires_at <= ?")
      .run(now - TICKET_RETENTION_MS);
    this.#db
      .prepare("INSERT INTO add_device_tickets VALUES (?, ?, NULL, NULL)")
      .run(digest(ticket), expiresAt);
    return { ticket, expiresAt };
  }

  /**
   * 兑换（等同已批准）：同一事务里消费 ticket、把设备登记为已确认的受信设备
   * （已受信的设备改为已确认），撤回它可能在等的批准请求，并建 AccessSession。
   * ticket 不存在、已用过或已过期返回 "invalid"；设备被本机撤销过返回 "revoked"，ticket 不消耗。
   */
  redeem(
    ticket: string,
    deviceId: string,
    label: DeviceLabel | undefined,
  ): { session: string } | "invalid" | "revoked" {
    return transaction(this.#db, () => {
      const now = Date.now();
      if (
        !this.#db
          .prepare(
            "SELECT 1 FROM add_device_tickets WHERE digest = ? AND redeemed_at IS NULL AND expires_at > ?",
          )
          .get(digest(ticket), now)
      )
        return "invalid";
      if (this.#db.prepare("SELECT 1 FROM revoked_devices WHERE id = ?").get(deviceId))
        return "revoked";
      this.#db
        .prepare("UPDATE add_device_tickets SET redeemed_at = ?, device_id = ? WHERE digest = ?")
        .run(now, deviceId, digest(ticket));
      const inserted = this.#db
        .prepare(
          "INSERT OR IGNORE INTO devices (id, name, kind, added_via, added_at, confirmed) VALUES (?, ?, ?, 'ticket', ?, 1)",
        )
        .run(deviceId, label?.name ?? null, label?.kind ?? null, now);
      if (inserted.changes === 0)
        this.#db.prepare("UPDATE devices SET confirmed = 1 WHERE id = ?").run(deviceId);
      this.#db
        .prepare("DELETE FROM pending_approvals WHERE device_id = ? AND denied_at IS NULL")
        .run(deviceId);
      const session = createSession(this.#db, deviceId);
      if (!session) throw new Error("Could not create an access session.");
      return { session };
    });
  }

  /** 本机查看：等待中、已被哪台设备兑换、或已过期（查不到也算过期）。 */
  status(ticket: string): TicketStatus {
    const row = this.#db
      .prepare(
        "SELECT t.expires_at, t.redeemed_at, d.name, d.kind FROM add_device_tickets t LEFT JOIN devices d ON d.id = t.device_id WHERE t.digest = ?",
      )
      .get(digest(ticket));
    if (typeof row?.redeemed_at === "number") {
      const kind = deviceKindSchema.safeParse(row.kind);
      return {
        state: "redeemed",
        device: {
          name: typeof row.name === "string" ? row.name : null,
          kind: kind.success ? kind.data : null,
        },
      };
    }
    if (typeof row?.expires_at === "number" && row.expires_at > Date.now())
      return { state: "waiting", expiresAt: row.expires_at };
    return { state: "expired" };
  }

  /** 作废尚未兑换的 ticket（关掉二维码、换新码时）。 */
  cancel(ticket: string): void {
    this.#db
      .prepare(
        "UPDATE add_device_tickets SET expires_at = ? WHERE digest = ? AND redeemed_at IS NULL",
      )
      .run(Date.now(), digest(ticket));
  }
}
