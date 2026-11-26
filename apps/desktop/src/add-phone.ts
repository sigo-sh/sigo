import {
  addDeviceCodeSchema,
  addDeviceLink,
  ticketStatusSchema,
  type TicketStatus,
} from "@sigo/access/contract";
import { environmentName } from "@sigo/environment/server";
import { z } from "zod";

import type { DesktopAccount } from "./account.ts";
import type { CompanionHost } from "./companion-host.ts";

// 「添加手机」：主进程把环境本机签发的 AddDeviceTicket（经托管 Companion）和账号服务签的一次性登录交接凭据
// 拼成二维码内容交给窗口。窗口同一时间只显示一张码：换新码、关掉对话框都会作废上一张的 ticket 与登录凭据。
// ticket 和登录凭据只在这里与二维码里出现，渲染进程拿到的是要画成二维码的链接。

/** 窗口看到的二维码：链接与毫秒到期时间（取 ticket 与登录凭据中较早的一个）。 */
export type AddPhoneCode = { link: string; expiresAt: number } | { unavailable: "signed_out" };

const issuedTicketSchema = z.object({
  ticket: z.string(),
  expiresAt: z.number().int(),
  environmentId: z.string(),
  fingerprint: z.string(),
});

export class AddPhone {
  readonly #companion: CompanionHost;
  readonly #account: DesktopAccount;
  #current: { ticket: string; login: string } | undefined;

  constructor(companion: CompanionHost, account: DesktopAccount) {
    this.#companion = companion;
    this.#account = account;
  }

  /** 签一张新码（先作废上一张）。未登录或这台电脑没挂到账号时不签。 */
  async start(): Promise<AddPhoneCode> {
    await this.stop();
    const account = this.#account.addDeviceAccount();
    if (!account) return { unavailable: "signed_out" };
    const [issued, login, computers] = await Promise.all([
      this.#companion
        .tickets({ action: "issue" })
        .then((result) => issuedTicketSchema.parse(result)),
      this.#account.issueAddDeviceLogin(),
      // 只用于手机确认页的「账号里的 N 台电脑」，读不到就不显示数字。
      this.#account.environments().catch(() => undefined),
    ]);
    if (!login) {
      await this.#companion.tickets({ action: "cancel", ticket: issued.ticket });
      return { unavailable: "signed_out" };
    }
    this.#current = { ticket: issued.ticket, login: login.token };
    const self = computers?.environments.find((environment) => environment.self);
    const code = addDeviceCodeSchema.parse({
      service: account.service.origin,
      environmentId: issued.environmentId,
      fingerprint: issued.fingerprint,
      ticket: issued.ticket,
      login: login.token,
      account: account.name.slice(0, 64),
      ...(account.provider && { provider: account.provider }),
      computer: (self?.name || environmentName()).slice(0, 64) || "Sigo",
      ...(computers &&
        computers.environments.length > 0 && {
          computers: computers.environments.length,
        }),
    });
    return { link: addDeviceLink(code), expiresAt: Math.min(issued.expiresAt, login.expiresAt) };
  }

  /** 当前这张码的状态：等待扫码、已被哪台设备兑换、已过期；没有码时为 undefined。 */
  async status(): Promise<TicketStatus | undefined> {
    const current = this.#current;
    if (!current) return;
    return ticketStatusSchema.parse(
      await this.#companion.tickets({ action: "status", ticket: current.ticket }),
    );
  }

  /** 关掉对话框：作废还没被兑换的 ticket 与登录凭据。 */
  async stop(): Promise<void> {
    const current = this.#current;
    this.#current = undefined;
    if (!current) return;
    await Promise.allSettled([
      this.#companion.tickets({ action: "cancel", ticket: current.ticket }),
      this.#account.cancelAddDeviceLogin(current.login),
    ]);
  }
}
