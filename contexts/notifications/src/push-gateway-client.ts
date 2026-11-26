import { createHash } from "node:crypto";

import { ENVIRONMENT_REQUEST_SCHEME, environmentRequestMessage } from "@sigo/relay/contract";

import { pushGatewayErrorSchema, type PushGatewayError } from "./contract.ts";

/** 环境侧调用推送网关所需：环境身份、此刻挂着的服务和环境私钥签名。 */
export interface PushGatewayConfig {
  environmentId: string;
  /** 此刻挂着的账号服务；没挂账号（或已解除）时 undefined，推送直连 Expo。 */
  service(): URL | undefined;
  /** 用环境私钥（ECDSA P-256、SHA-256）签名，返回 P1363 签名的 base64url。 */
  sign(message: string): Promise<string>;
}

export type GatewayReply =
  | { kind: "ok"; body: unknown }
  /** 服务没有网关路由（切换期的旧版服务）：改为直连 Expo。 */
  | { kind: "unsupported" }
  | { kind: "error"; status: number; error: PushGatewayError["error"] | undefined };

/** 判定服务没有网关后，多久再试一次。 */
const UNSUPPORTED_RETRY_MS = 60 * 60 * 1000;
const GATEWAY_TIMEOUT_MS = 5000;

/** 向服务端推送网关发环境签名的请求。 */
export class PushGatewayClient {
  readonly #config: PushGatewayConfig;
  /** 没有网关的服务 origin → 到这个时间前不再尝试。 */
  readonly #unsupported = new Map<string, number>();

  constructor(config: PushGatewayConfig) {
    this.#config = config;
  }

  get environmentId(): string {
    return this.#config.environmentId;
  }

  /** 此刻该走的网关服务；没挂账号或服务没有网关时 undefined。 */
  service(): URL | undefined {
    const service = this.#config.service();
    if (!service) return;
    const until = this.#unsupported.get(service.origin);
    if (until !== undefined && until > Date.now()) return;
    return service;
  }

  async request(
    service: URL,
    method: "PUT" | "DELETE" | "POST",
    path: string,
    body: object | undefined,
    signal: AbortSignal,
  ): Promise<GatewayReply> {
    const text = body === undefined ? "" : JSON.stringify(body);
    const timestamp = Date.now();
    const signature = await this.#config.sign(
      environmentRequestMessage({
        method,
        path,
        timestamp,
        bodyDigest: createHash("sha256").update(text).digest("base64url"),
      }),
    );
    const response = await fetch(new URL(path, service), {
      method,
      headers: {
        ...(text && { "Content-Type": "application/json" }),
        Authorization: `${ENVIRONMENT_REQUEST_SCHEME} ${timestamp}.${signature}`,
      },
      ...(text && { body: text }),
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(GATEWAY_TIMEOUT_MS)]),
    });
    const reply: unknown = await response.json().catch(() => undefined);
    if (response.ok) return { kind: "ok", body: reply };
    const error = pushGatewayErrorSchema.safeParse(reply);
    if (response.status === 404 && !error.success) {
      this.#unsupported.set(service.origin, Date.now() + UNSUPPORTED_RETRY_MS);
      return { kind: "unsupported" };
    }
    return { kind: "error", status: response.status, error: error.data?.error };
  }
}
