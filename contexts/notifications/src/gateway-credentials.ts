import type { DatabaseSync } from "node:sqlite";

import { z } from "zod";

import { pushCredentialPath, type GatewayCredential, type LiveActivityReport } from "./contract.ts";
import type { GatewayReply, PushGatewayClient } from "./push-gateway-client.ts";

// 环境这一侧的推送凭据（ADR-0007、SIGO-83）：登录自建服务的官方 App 在推送登记里附上官方网关签发的凭据，
// Companion 拿它把密封投递和实时活动上报交给官方网关。凭据作废的三种情形都在这里收口：
// 设备被撤销或换了登记时到网关删除；网关说凭据无效（App 已退出、已换新凭据）时不再使用。

/** 经凭据发出的投递，`deliveries.via` 记为这个前缀加网关 origin。 */
export const CREDENTIAL_VIA_PREFIX = "credential ";

/** 一台设备此刻能走的凭据。 */
export interface CredentialRoute {
  gateway: URL;
  credential: string;
}

/** 实时活动心跳：内容没变时多久重报一次（与服务网关的上报一致）。 */
export const LIVE_ACTIVITY_HEARTBEAT_MS: number = 10 * 60 * 1000;

const rowSchema = z.object({
  credential: z.string(),
  device: z.string(),
  gateway: z.string(),
  registration: z.string(),
  current: z.number(),
});

export class GatewayCredentials {
  readonly #db: DatabaseSync;
  readonly #client: PushGatewayClient;
  /** 每份凭据上次成功报出的实时活动内容（不落盘）：相同就只按心跳重报。 */
  readonly #reported = new Map<string, { gateway: string; signature: string; at: number }>();

  constructor(db: DatabaseSync, client: PushGatewayClient) {
    this.#db = db;
    this.#client = client;
    // 不随设备撤销级联删除：留着才知道要去网关作废哪份凭据。
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS gateway_credentials (
        credential TEXT PRIMARY KEY, device TEXT NOT NULL, gateway TEXT NOT NULL,
        registration TEXT NOT NULL, current INTEGER NOT NULL
      );
    `);
  }

  /** 设备（重新）登记：之前的凭据都不再用，带了新凭据就记下它。 */
  remember(device: string, registration: string, credential: GatewayCredential | undefined): void {
    this.#db.prepare("UPDATE gateway_credentials SET current = 0 WHERE device = ?").run(device);
    if (!credential) return;
    this.#db
      .prepare(
        `INSERT INTO gateway_credentials (credential, device, gateway, registration, current)
         VALUES (?, ?, ?, ?, 1)
         ON CONFLICT(credential) DO UPDATE SET device=excluded.device, gateway=excluded.gateway,
           registration=excluded.registration, current=1`,
      )
      .run(credential.credential, device, credential.gateway, registration);
  }

  /** 这台设备（这份登记）此刻能走的凭据；网关被判定为旧版时不走。 */
  route(device: string, registration: string): CredentialRoute | undefined {
    const row = this.#db
      .prepare(
        `SELECT gateway, credential FROM gateway_credentials
         WHERE device = ? AND registration = ? AND current = 1`,
      )
      .get(device, registration);
    const parsed = z.object({ gateway: z.string(), credential: z.string() }).safeParse(row);
    if (!parsed.success) return;
    const gateway = new URL(parsed.data.gateway);
    return this.#client.supports(gateway)
      ? { gateway, credential: parsed.data.credential }
      : undefined;
  }

  async #call(
    route: CredentialRoute,
    method: "PUT" | "DELETE" | "POST",
    path: string,
    body: object | undefined,
    signal: AbortSignal,
  ): Promise<GatewayReply> {
    const reply = await this.#client.credentialRequest(
      route.gateway,
      route.credential,
      method,
      path,
      body,
      signal,
    );
    // 凭据已作废（App 退出、换了新凭据、被撤销）：不再用它，等手机重新登记。
    if (reply.kind === "error" && reply.error === "invalid_credential")
      this.#forget(route.credential);
    return reply;
  }

  #forget(credential: string) {
    this.#db.prepare("DELETE FROM gateway_credentials WHERE credential = ?").run(credential);
    this.#reported.delete(credential);
  }

  send(
    route: CredentialRoute,
    forwardId: string,
    message: object,
    signal: AbortSignal,
  ): Promise<GatewayReply> {
    return this.#call(
      route,
      "POST",
      pushCredentialPath("send"),
      { id: forwardId, message },
      signal,
    );
  }

  receipts(route: CredentialRoute, ids: string[], signal: AbortSignal): Promise<GatewayReply> {
    return this.#call(route, "POST", pushCredentialPath("receipts"), { ids }, signal);
  }

  /**
   * 作废不再用的凭据：设备已不受信或不再有推送登记、换了登记，或已被新凭据替换。网关确认删除，或回答
   * 凭据本已无效时才从本地删掉；网络失败的留到下一轮。
   */
  async sync(
    registrationOf: (device: string) => string | undefined,
    signal: AbortSignal,
  ): Promise<void> {
    const rows = this.#db
      .prepare("SELECT credential, device, gateway, registration, current FROM gateway_credentials")
      .all()
      .map((row) => rowSchema.parse(row));
    for (const row of rows) {
      if (row.current === 1 && registrationOf(row.device) === row.registration) continue;
      const route = { gateway: new URL(row.gateway), credential: row.credential };
      const reply = await this.#call(
        route,
        "DELETE",
        pushCredentialPath(),
        undefined,
        signal,
      ).catch(() => undefined);
      if (reply && (reply.kind === "ok" || reply.kind === "unsupported"))
        this.#forget(row.credential);
    }
  }

  /**
   * 给每台经凭据推送、登记了展示密钥的手机各报一份实时活动：密文只有它自己的那份。`signature` 是这台电脑
   * 此刻计数与最前一条的摘要，相同就只按心跳重报。
   */
  async reportLiveActivity(
    recipients: readonly { device: string; registration: string; installation: string }[],
    report: (installation: string) => LiveActivityReport,
    signature: string,
    signal: AbortSignal,
  ): Promise<void> {
    const now = Date.now();
    for (const { device, registration, installation } of recipients) {
      const route = this.route(device, registration);
      if (!route) continue;
      const own = `${signature}\n${installation}`;
      const reported = this.#reported.get(route.credential);
      if (
        reported?.gateway === route.gateway.origin &&
        reported.signature === own &&
        now - reported.at < LIVE_ACTIVITY_HEARTBEAT_MS
      )
        continue;
      const reply = await this.#call(
        route,
        "PUT",
        pushCredentialPath("live-activity"),
        report(installation),
        signal,
      ).catch(() => undefined);
      if (reply?.kind === "ok")
        this.#reported.set(route.credential, {
          gateway: route.gateway.origin,
          signature: own,
          at: now,
        });
      else this.#reported.delete(route.credential);
    }
  }

  /** 最早一份该按心跳重报的时间。 */
  nextHeartbeat(): number | undefined {
    let next: number | undefined;
    for (const { at } of this.#reported.values())
      next = Math.min(next ?? Infinity, at + LIVE_ACTIVITY_HEARTBEAT_MS);
    return next;
  }

  /** 推送循环停下时撤掉经凭据报出的计数。尽力而为，过期也会被网关忽略。 */
  async retireLiveActivity(): Promise<void> {
    const reported = [...this.#reported];
    this.#reported.clear();
    await Promise.all(
      reported.map(([credential, { gateway }]) =>
        this.#client
          .credentialRequest(
            new URL(gateway),
            credential,
            "DELETE",
            pushCredentialPath("live-activity"),
            undefined,
            AbortSignal.timeout(2000),
          )
          .catch(() => undefined),
      ),
    );
  }
}
