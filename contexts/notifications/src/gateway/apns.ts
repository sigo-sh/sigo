import type { ApnsEnvironment } from "../contract.ts";

// APNs 直连（token 认证，.p8）：实时活动推送只对 token 认证的连接开放，Expo Push 代发不了。
// 只用 WebCrypto 与 fetch，Worker 内可跑。APNs 只收 HTTP/2：线上 Worker 的外发经 Cloudflare 升到
// HTTP/2；本地 workerd 只有 HTTP/1.1，本地验收经 `origin` 指到本机转发器。

export interface ApnsConfig {
  keyId: string;
  teamId: string;
  /** .p8 的 PEM 原文（PKCS#8 P-256 私钥）。 */
  privateKey: string;
  /** App 的 bundle id；实时活动的 topic 是 `<bundle>.push-type.liveactivity`。 */
  bundleId: string;
  /** 只给本地验收和测试：替换 APNs 主机（必须是 http://127.0.0.1）。 */
  origin?: string | undefined;
}

export interface ApnsRequest {
  environment: ApnsEnvironment;
  token: string;
  priority: 5 | 10;
  payload: object;
}

export type ApnsResult =
  | { ok: true }
  /** token 已失效（410，或 400 BadDeviceToken）：不再用它。 */
  | { ok: false; gone: boolean; status: number; reason: string | undefined };

const HOSTS: Record<ApnsEnvironment, string> = {
  sandbox: "https://api.sandbox.push.apple.com",
  production: "https://api.push.apple.com",
};
/** Apple 要求 provider token 20–60 分钟内复用，超过 1 小时作废。 */
const TOKEN_REUSE_MS = 40 * 60 * 1000;
const APNS_TIMEOUT_MS = 10_000;

function base64url(bytes: Uint8Array | string) {
  const data = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  let binary = "";
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function pkcs8(pem: string) {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s+/g, "");
  return Uint8Array.from(atob(body), (char) => char.charCodeAt(0));
}

/** 检查本地 origin 覆盖：只认本机 http，线上一律用 Apple 的主机。 */
function readOrigin(origin: string | undefined) {
  if (origin === undefined) return;
  const url = new URL(origin);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1")
    throw new Error("Invalid APNs origin.");
  return url.origin;
}

export class ApnsClient {
  readonly #config: ApnsConfig;
  readonly #origin: string | undefined;
  #key: ReturnType<typeof crypto.subtle.importKey> | undefined;
  #token: { value: string; issuedAt: number } | undefined;

  constructor(config: ApnsConfig) {
    this.#config = config;
    this.#origin = readOrigin(config.origin);
  }

  get liveActivityTopic(): string {
    return `${this.#config.bundleId}.push-type.liveactivity`;
  }

  async #providerToken(now: number) {
    if (this.#token && now - this.#token.issuedAt < TOKEN_REUSE_MS) return this.#token.value;
    this.#key ??= crypto.subtle.importKey(
      "pkcs8",
      pkcs8(this.#config.privateKey),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );
    const header = base64url(JSON.stringify({ alg: "ES256", kid: this.#config.keyId }));
    const claims = base64url(
      JSON.stringify({ iss: this.#config.teamId, iat: Math.floor(now / 1000) }),
    );
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      await this.#key,
      new TextEncoder().encode(`${header}.${claims}`),
    );
    const value = `${header}.${claims}.${base64url(new Uint8Array(signature))}`;
    this.#token = { value, issuedAt: now };
    return value;
  }

  /** 发一条 `liveactivity` 推送。网络失败时抛错，由调用方下次重试。 */
  async sendLiveActivity(request: ApnsRequest, now: number = Date.now()): Promise<ApnsResult> {
    const origin = this.#origin ?? HOSTS[request.environment];
    const response = await fetch(`${origin}/3/device/${request.token}`, {
      method: "POST",
      headers: {
        authorization: `bearer ${await this.#providerToken(now)}`,
        "apns-push-type": "liveactivity",
        "apns-topic": this.liveActivityTopic,
        "apns-priority": String(request.priority),
        "content-type": "application/json",
        // 本地转发器据此选 sandbox / production 主机；APNs 忽略未知请求头。
        ...(this.#origin && { "x-sigo-apns-environment": request.environment }),
      },
      body: JSON.stringify(request.payload),
      redirect: "manual",
      signal: AbortSignal.timeout(APNS_TIMEOUT_MS),
    });
    if (response.ok) {
      await response.body?.cancel();
      return { ok: true };
    }
    const reason = await response
      .json()
      .then((body: unknown) =>
        typeof body === "object" && body && "reason" in body && typeof body.reason === "string"
          ? body.reason
          : undefined,
      )
      .catch(() => undefined);
    // 403 ExpiredProviderToken / InvalidProviderToken：下次重新签。
    if (response.status === 403) this.#token = undefined;
    return {
      ok: false,
      gone:
        response.status === 410 ||
        (response.status === 400 &&
          (reason === "BadDeviceToken" || reason === "DeviceTokenNotForTopic")),
      status: response.status,
      reason,
    };
  }
}
