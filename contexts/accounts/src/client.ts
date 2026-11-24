import {
  ACCOUNT_ENVIRONMENTS_PATH,
  accountEnvironmentsSchema,
  bootstrapGrantPath,
  bootstrapGrantResponseSchema,
  type AccountEnvironments,
  type DeviceKey,
} from "@herdbeat/relay/contract";

import {
  ACCOUNT_AUTH_PATH,
  ADD_DEVICE_LOGIN_PATH,
  addDeviceLoginSchema,
  accountSessionSchema,
  accountTokenSchema,
  APPLE_REVOKE_FAILED_CODE,
  authErrorSchema,
  checkServiceMetadata,
  DEVICE_USER_CODE_PARAM,
  deviceReviewSchema,
  SERVICE_METADATA_PATH,
  STALE_SESSION_CODE,
  type AccountSession,
  type AddDeviceLogin,
  type DeviceReview,
  type ServiceCheck,
} from "./contract.ts";

// 账号服务（与中继同一个 Worker）的 HTTP 客户端：Web、手机、桌面主进程共用（React-free，只用 fetch）。
// 统一用 Bearer 会话；凡是要会话的请求，没有会话或服务回 401 都抛 AccountSessionExpired，由各端决定回到登录页。

/** 没有账号会话，或会话已失效（过期、被撤销、账号已删除）：回到登录页。 */
export class AccountSessionExpired extends Error {
  override name = "AccountSessionExpired";
}

/** 账号服务不肯为这台电脑代签 grant：账号里没有它（或它属于别的账号）。 */
export class GrantRefused extends Error {
  override name = "GrantRefused";
}

/** 会话签发超过一天：服务要求重新登录后才能删号。 */
export class StaleSessionError extends Error {
  override name = "StaleSessionError";
}

/** 服务暂时撤销不了 Apple 登录授权：账号没有删除，稍后重试。 */
export class AppleRevokeError extends Error {
  override name = "AppleRevokeError";
}

/**
 * 删号失败的响应换成有类型的错误：会话太旧要重新登录、Apple 授权暂时撤销不了，其他都是普通失败。
 * 手机经 better-auth 客户端删号，也用它解读错误。
 */
export function accountDeletionError(status: number, body: unknown): Error {
  const error = authErrorSchema.safeParse(body);
  if (status === 400 && error.success && error.data.code === STALE_SESSION_CODE)
    return new StaleSessionError("Sign in again before deleting the account.");
  if (status === 503 && error.success && error.data.code === APPLE_REVOKE_FAILED_CODE)
    return new AppleRevokeError("Apple sign-in could not be revoked.");
  return new Error("Account deletion failed.");
}

/** 打开或切换服务时的判定：元数据判定之外，还有连不上一种情况。 */
export type ServiceProbe = ServiceCheck | { ok: false; reason: "unreachable" };

export interface AccountApiOptions {
  /** 本机保存的账号会话 token；未登录时为 undefined。 */
  bearer(): string | undefined | Promise<string | undefined>;
  /** 浏览器页面的 origin：探测服务时要求服务允许它（App 与桌面不传，不走 CORS）。 */
  webOrigin?: string;
  /** 浏览器和桌面拒绝跟随重定向（RN 的 fetch 不支持该选项，手机不传）。 */
  redirect?: "error";
  timeoutMs?: number;
}

type RequestOptions = Omit<RequestInit, "signal" | "redirect"> & {
  signal?: AbortSignal | undefined;
};

const DEFAULT_TIMEOUT_MS = 10_000;

/** 一个服务的账号接口。 */
export class AccountApi {
  readonly service: URL;
  readonly #options: AccountApiOptions;

  constructor(service: URL, options: AccountApiOptions) {
    this.service = service;
    this.#options = options;
  }

  /**
   * 读 `/.well-known/herdbeat` 判断服务能否用。网络失败（含 CORS、重定向、超时）都算连不上；
   * 调用方取消时照常抛出。
   */
  async probe(signal?: AbortSignal): Promise<ServiceProbe> {
    let response: Response;
    try {
      response = await this.#fetch(new URL(SERVICE_METADATA_PATH, this.service), { signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      return { ok: false, reason: "unreachable" };
    }
    if (!response.ok) return { ok: false, reason: "not_herdbeat" };
    const body: unknown = await response.json().catch(() => undefined);
    return checkServiceMetadata(this.service, body, this.#options.webOrigin);
  }

  /** Web 登录交接：用一次性 token 换 Bearer 会话 token；token 失效或已用过时返回 undefined。 */
  async redeemWebHandoff(token: string, signal?: AbortSignal): Promise<string | undefined> {
    const response = await this.#fetch(this.#auth("/one-time-token/verify"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      signal,
    });
    if (!response.ok) return undefined;
    return response.headers.get("set-auth-token") ?? undefined;
  }

  /** 当前会话的账号；没有会话或会话已失效时为 null。 */
  async readSession(signal?: AbortSignal): Promise<AccountSession> {
    const token = await this.#options.bearer();
    if (!token) return null;
    const response = await this.#fetch(this.#auth("/get-session"), {
      headers: authorized(token),
      signal,
    });
    if (response.status === 401) return null;
    if (!response.ok) throw new Error("Account service unavailable.");
    return accountSessionSchema.parse(await response.json());
  }

  /** 「我的电脑」：账号的电脑配额与已挂的环境（含在线状态与环境公钥）。 */
  async readEnvironments(signal?: AbortSignal): Promise<AccountEnvironments> {
    const response = await this.#authorized(new URL(ACCOUNT_ENVIRONMENTS_PATH, this.service), {
      signal,
    });
    if (!response.ok) throw new Error("Environments unavailable.");
    return accountEnvironmentsSchema.parse(await response.json());
  }

  /** 账号 JWT（15 分钟）：中继凭它放行隧道，只证明账号，不能当 AccessSession 用。 */
  async readAccountToken(signal?: AbortSignal): Promise<string> {
    const response = await this.#authorized(this.#auth("/token"), { signal });
    if (!response.ok) throw new Error("Account token unavailable.");
    return accountTokenSchema.parse(await response.json()).token;
  }

  /** 为本设备公钥申请一次性 BootstrapGrant（60 秒、只对这台电脑和这把设备钥有效）。 */
  async requestBootstrapGrant(
    environmentId: string,
    key: DeviceKey,
    signal?: AbortSignal,
  ): Promise<string> {
    const response = await this.#authorized(
      new URL(bootstrapGrantPath(environmentId), this.service),
      { method: "POST", body: JSON.stringify({ key }), signal },
    );
    if (response.status === 404) throw new GrantRefused("The service refused to sign a grant.");
    if (!response.ok) throw new Error("Grant unavailable.");
    return bootstrapGrantResponseSchema.parse(await response.json()).grant;
  }

  /** `herdbeat login` 短码的当前状态；读取即把短码认领到当前账号。短码过期或无效时返回 undefined。 */
  async readDeviceReview(
    userCode: string,
    signal?: AbortSignal,
  ): Promise<DeviceReview | undefined> {
    const url = this.#auth("/device");
    url.searchParams.set(DEVICE_USER_CODE_PARAM, userCode);
    const response = await this.#authorized(url, { signal });
    if (response.status === 400) return undefined;
    if (!response.ok) throw new Error("Device code unavailable.");
    return deviceReviewSchema.parse(await response.json());
  }

  /** 批准或拒绝短码。结果未知时不自动重试，由用户重新操作。 */
  async decideDevice(userCode: string, decision: "approve" | "deny"): Promise<void> {
    const response = await this.#authorized(this.#auth(`/device/${decision}`), {
      method: "POST",
      body: JSON.stringify({ userCode }),
    });
    if (!response.ok) throw new Error("Device decision failed.");
  }

  /** 「添加手机」：签一张一次性登录交接凭据（5 分钟）。 */
  async issueAddDeviceLogin(signal?: AbortSignal): Promise<AddDeviceLogin> {
    const response = await this.#authorized(this.#auth(ADD_DEVICE_LOGIN_PATH + "/issue"), {
      method: "POST",
      body: "{}",
      signal,
    });
    const body = addDeviceLoginSchema.safeParse(await response.json().catch(() => undefined));
    if (!response.ok || !body.success) throw new Error("Add-device login unavailable.");
    return body.data;
  }

  /** 作废没用上的登录交接凭据。 */
  async cancelAddDeviceLogin(token: string, signal?: AbortSignal): Promise<void> {
    const response = await this.#authorized(this.#auth(ADD_DEVICE_LOGIN_PATH + "/cancel"), {
      method: "POST",
      body: JSON.stringify({ token }),
      signal,
    });
    if (!response.ok) throw new Error("Add-device login cancel failed.");
  }

  /** 在服务上注销会话；没有会话或会话已失效时同样视为已退出。 */
  async signOut(signal?: AbortSignal): Promise<void> {
    try {
      const response = await this.#authorized(this.#auth("/sign-out"), {
        method: "POST",
        body: "{}",
        signal,
      });
      if (!response.ok) throw new Error("Sign out failed.");
    } catch (error) {
      if (!(error instanceof AccountSessionExpired)) throw error;
    }
  }

  /**
   * 删除账号：服务撤销 Apple token、解除账号下全部电脑的链接，删除会话与登录身份。
   * 结果未知时不自动重试，由用户重新操作。
   */
  async deleteAccount(): Promise<void> {
    const response = await this.#authorized(this.#auth("/delete-user"), {
      method: "POST",
      body: "{}",
    });
    if (!response.ok)
      throw accountDeletionError(response.status, await response.json().catch(() => undefined));
  }

  #auth(path: string) {
    return new URL(ACCOUNT_AUTH_PATH + path, this.service);
  }

  /** 带会话的请求：没有会话或 401 时抛 AccountSessionExpired。 */
  async #authorized(url: URL, init: RequestOptions) {
    const token = await this.#options.bearer();
    if (!token) throw new AccountSessionExpired("Account session required.");
    const response = await this.#fetch(url, {
      ...init,
      headers: authorized(token, init.body !== undefined),
    });
    if (response.status === 401) throw new AccountSessionExpired("Account session expired.");
    return response;
  }

  #fetch(url: URL, init: RequestOptions) {
    const { signal, ...rest } = init;
    const timeout = AbortSignal.timeout(this.#options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    return fetch(url.href, {
      ...rest,
      credentials: "omit",
      ...(this.#options.redirect && { redirect: this.#options.redirect }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  }
}

function authorized(bearer: string, json = false): Record<string, string> {
  return {
    Authorization: `Bearer ${bearer}`,
    ...(json && { "Content-Type": "application/json" }),
  };
}
