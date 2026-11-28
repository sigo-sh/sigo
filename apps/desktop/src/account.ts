import { createHash, randomBytes } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { AccountApi, AccountSessionExpired } from "@sigo/accounts/client";
import {
  ACCOUNT_AUTH_PATH,
  accountProviderSchema,
  DESKTOP_PROTOCOL,
  DESKTOP_SIGN_IN_PATH,
  DESKTOP_TOKEN_PATH,
  desktopTokenSchema,
  readDesktopHandoff,
  type AccountProvider,
  type AddDeviceLogin,
} from "@sigo/accounts/contract";
import type { AccountLinkStatus } from "@sigo/environment/contract";
import type { AccountEnvironments, DeviceKey } from "@sigo/relay/contract";
import { app, safeStorage, shell } from "electron";
import { z } from "zod";

// 桌面账号：主进程持有账号会话（Bearer），渲染进程只经 IPC 读到展示用的状态。
// 登录走 @better-auth/electron 的服务端协议：系统浏览器登录 → 深链带回授权码 → 主进程凭 PKCE verifier 换会话。
// 换到会话后立即经本机主人 API 把会话交给 Companion 登记 EnvironmentLink（与本机页面、`sigo login` 同一实现），
// Companion 挂上后自己按新链接接入中继。主进程不读写环境状态目录（ADR-0014）。

/** 渲染进程看到的账号状态；不含任何凭据。 */
export type DesktopAccountState =
  | { kind: "unavailable" }
  | {
      kind: "signed_out";
      providers: AccountProvider[];
      failed?: DesktopSignInFailure;
      /** 这台电脑已挂到该服务的账号（`sigo login` 或此前的桌面登录），只是桌面没有账号会话。 */
      linked?: { server: string };
    }
  | { kind: "signing_in"; provider: AccountProvider }
  | {
      kind: "signed_in";
      account: { name: string; email: string };
      /** 登录方式；升级前保存的会话没有记录。 */
      provider?: AccountProvider;
      /** 账号服务的主机名（「服务器」）。 */
      server: string;
      link: "linked" | "quota_reached" | "environment_taken" | "failed";
      quota?: number;
    };

export type DesktopSignInFailure = "sign_in_failed" | "service_unreachable";

const storedSessionSchema = z.object({
  service: z.string(),
  token: z.string().min(1),
  account: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  provider: accountProviderSchema.optional(),
});
type StoredSession = z.infer<typeof storedSessionSchema>;

type LinkResult = {
  outcome: "linked" | "quota_reached" | "environment_taken" | "failed";
  quota?: number;
};

/** 这台电脑此刻挂着的账号（Companion 报告）；没挂为 null。 */
type EnvironmentLinked = AccountLinkStatus["linked"];

/** 挂账号的结果按桌面账号状态收窄：还在等或以别的原因结束都算失败。 */
function linkResult(status: AccountLinkStatus): LinkResult {
  const login = status.login;
  switch (login?.state) {
    case "linked":
    case "environment_taken":
      return { outcome: login.state };
    case "quota_reached":
      return { outcome: login.state, ...(login.quota !== undefined && { quota: login.quota }) };
    default:
      return { outcome: "failed" };
  }
}

/** 读挂账号状态最多等这么久：Companion 重启期间托盘与设置页不长时间卡住，按上次读到的显示。 */
const LINK_STATUS_TIMEOUT_MS = 3_000;

/** 「我的电脑」：账号下的电脑与配额，`self` 标出这台电脑。 */
export type DesktopEnvironments = Omit<AccountEnvironments, "environments"> & {
  environments: (AccountEnvironments["environments"][number] & { self: boolean })[];
};

const REQUEST_TIMEOUT_MS = 10_000;

/** 设计稿：桌面只提供 GitHub、Google；Sign in with Apple 只在 iOS（和 Web）上提供。 */
function onDesktop(provider: AccountProvider) {
  return provider !== "apple";
}

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return {
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
    state: randomBytes(16).toString("base64url"),
  };
}

/** 这台电脑的环境：环境 id 与挂账号都经 Companion（本机主人 API）。 */
export interface DesktopEnvironmentPort {
  /** 环境 id，用来在「我的电脑」里标出自己。 */
  id(): Promise<string>;
  /** 此刻挂着的账号与最近一轮挂账号的结果。 */
  linkStatus(signal: AbortSignal): Promise<AccountLinkStatus>;
  /** 用账号会话把这台电脑挂到账号；挂上后 Companion 自己重连中继。 */
  link(service: URL, bearer: string): Promise<AccountLinkStatus>;
}

export interface DesktopAccountOptions {
  /** 账号服务 origin；未配置时桌面只在本机使用，不提供登录。 */
  service: URL | undefined;
  environment: DesktopEnvironmentPort;
  /** 状态变化时调用，用于通知窗口刷新。 */
  onChange(): void;
}

export class DesktopAccount {
  readonly #options: DesktopAccountOptions;
  readonly #sessionFile: string;
  #session: StoredSession | undefined;
  #link: LinkResult | undefined;
  /** 最近一次从 Companion 读到的账号链接；读不到时沿用。 */
  #linked: EnvironmentLinked | undefined;
  #pending: { provider: AccountProvider; state: string; verifier: string } | undefined;
  #failed: DesktopSignInFailure | undefined;
  #providers: AccountProvider[] | undefined;
  #protocolRegistered = false;

  constructor(options: DesktopAccountOptions) {
    this.#options = options;
    this.#sessionFile = join(app.getPath("userData"), "account-session.bin");
    this.#session = this.#readSession();
  }

  /** 本机是否持有账号会话（开机启动的默认值随它走）。 */
  get signedIn(): boolean {
    return this.#session !== undefined;
  }

  /** 当前状态；首次读取时向服务查询可用登录方式，失败时按 GitHub、Google 显示。 */
  async state(): Promise<DesktopAccountState> {
    const { service } = this.#options;
    if (!service) return { kind: "unavailable" };
    if (this.#pending) return { kind: "signing_in", provider: this.#pending.provider };
    if (this.#session) {
      const link = this.#link ?? (await this.#storedLink());
      return {
        kind: "signed_in",
        account: { name: this.#session.account.name, email: this.#session.account.email },
        ...(this.#session.provider && { provider: this.#session.provider }),
        server: service.host,
        link: link.outcome,
        ...(link.quota !== undefined && { quota: link.quota }),
      };
    }
    this.#providers ??= await this.#readProviders(service);
    return {
      kind: "signed_out",
      providers: this.#providers,
      ...(this.#failed && { failed: this.#failed }),
      ...((await this.#linkedWithoutSession(service)) && { linked: { server: service.host } }),
    };
  }

  /** 打开系统浏览器开始登录；结果经深链回到 handleDeepLink。 */
  async signIn(provider: unknown): Promise<void> {
    const { service } = this.#options;
    const parsed = accountProviderSchema.safeParse(provider);
    if (!service || !parsed.success) return;
    const login = pkce();
    this.#registerProtocol();
    this.#pending = { provider: parsed.data, state: login.state, verifier: login.verifier };
    this.#failed = undefined;
    this.#options.onChange();
    const url = new URL(`${DESKTOP_SIGN_IN_PATH}/${parsed.data}`, service);
    url.searchParams.set("state", login.state);
    url.searchParams.set("code_challenge", login.challenge);
    await shell.openExternal(url.href, { activate: true });
  }

  /** 放弃等待中的登录（用户关掉了浏览器之类）。 */
  cancelSignIn(): void {
    if (!this.#pending) return;
    this.#pending = undefined;
    this.#options.onChange();
  }

  /** 处理 `sh.sigo.desktop:/auth/callback#…` 深链；与等待中的登录不匹配时忽略。 */
  async handleDeepLink(link: string): Promise<void> {
    const handoff = readDesktopHandoff(link);
    const pending = this.#pending;
    const { service } = this.#options;
    if (!handoff || !pending || !service) return;
    if (handoff.kind === "code" && handoff.state !== pending.state) return;
    this.#pending = undefined;
    try {
      if (handoff.kind === "error") {
        this.#failed = "sign_in_failed";
        return;
      }
      const session = await this.#exchange(service, handoff.code, pending);
      if (!session) {
        this.#failed = "sign_in_failed";
        return;
      }
      this.#session = session;
      this.#writeSession(session);
      await this.#linkEnvironment(service, session);
    } catch (error: unknown) {
      console.error(error);
      this.#failed = "service_unreachable";
    } finally {
      this.#options.onChange();
    }
  }

  /**
   * 「我的电脑」：用账号会话读账号下的电脑与配额。未登录返回 undefined；
   * 会话已失效（401）时清掉本地会话回到未登录，其他失败抛错。
   */
  async environments(): Promise<DesktopEnvironments | undefined> {
    const body = await this.#withSession((api) => api.readEnvironments());
    if (!body) return;
    // Companion 正在重启时认不出自己：照常列出，只是这一次不标「这台电脑」。
    const self = await this.#options.environment.id().catch(() => undefined);
    return {
      quota: body.quota,
      environments: body.environments.map((environment) =>
        Object.assign(environment, { self: environment.id === self }),
      ),
    };
  }

  /** 账号服务 origin；未配置时桌面只在本机使用。 */
  get service(): URL | undefined {
    return this.#options.service;
  }

  /** 渲染进程经中继打开账号下另一台电脑时给中继看的账号 JWT；未登录或会话已失效时为 undefined。 */
  async relayCredential(signal: AbortSignal): Promise<string | undefined> {
    if (!this.#options.service) return;
    return this.#withSession((api) => api.readAccountToken(signal));
  }

  /**
   * 为渲染进程在另一台电脑上的设备公钥申请一次性 BootstrapGrant（SIGO-167，设备钥在渲染进程）。账号会话失效时清掉本地会话，
   * 错误照常抛出（AccountSessionExpired / GrantRefused），由接入流程按「账号里没有这台电脑」处理。
   */
  async issueGrant(environmentId: string, key: DeviceKey, signal: AbortSignal): Promise<string> {
    const session = this.#session;
    const api = this.#api();
    if (!api) throw new AccountSessionExpired("Not signed in.");
    try {
      return await api.requestBootstrapGrant(environmentId, key, signal);
    } catch (error) {
      if (error instanceof AccountSessionExpired && this.#session === session)
        this.#forgetSession();
      throw error;
    }
  }

  /** 已登录且这台电脑已挂到该账号时，放进「添加手机」二维码的账号信息。 */
  async addDeviceAccount(): Promise<
    { service: URL; name: string; provider: AccountProvider | undefined } | undefined
  > {
    const { service } = this.#options;
    const session = this.#session;
    if (!service || !session) return;
    if ((this.#link ?? (await this.#storedLink())).outcome !== "linked") return;
    return {
      service,
      name: session.account.name.trim() || session.account.email,
      provider: session.provider,
    };
  }

  /**
   * 「添加手机」：凭账号会话请服务签一张一次性登录交接凭据（5 分钟）。未登录返回 undefined；
   * 会话已失效时清掉本地会话回到未登录。
   */
  issueAddDeviceLogin(): Promise<AddDeviceLogin | undefined> {
    return this.#withSession((api) => api.issueAddDeviceLogin());
  }

  /** 关掉二维码或换新码时作废没用上的登录交接凭据（尽力而为，凭据 5 分钟后也会自然失效）。 */
  async cancelAddDeviceLogin(token: string): Promise<void> {
    const api = this.#api();
    if (!api) return;
    try {
      await api.cancelAddDeviceLogin(token);
    } catch (error: unknown) {
      console.error(error);
    }
  }

  /**
   * 退出登录：在服务上注销会话（尽力而为，离线时也清本地），删掉本机保存的会话。
   * 这台电脑仍挂在账号上（和 `sigo login` 过的服务器一样，环境链接不依赖登录会话），手机照常能打开它。
   */
  async signOut(): Promise<void> {
    const session = this.#session;
    const api = this.#api();
    if (!api) return;
    try {
      await api.signOut();
    } catch (error: unknown) {
      // 服务不可达：会话 7 天后自然过期，本机照样退出。
      console.error(error);
    }
    if (this.#session === session) this.#forgetSession();
  }

  /** 用本机保存的账号会话请求账号服务；未登录时为 undefined。 */
  #api(): AccountApi | undefined {
    const { service } = this.#options;
    const token = this.#session?.token;
    if (!service || !token) return;
    return new AccountApi(service, { bearer: () => token, redirect: "error" });
  }

  /** 带会话的请求：未登录返回 undefined；会话已失效时清掉本地会话回到未登录，其他失败抛错。 */
  async #withSession<T>(run: (api: AccountApi) => Promise<T>): Promise<T | undefined> {
    const session = this.#session;
    const api = this.#api();
    if (!api) return;
    try {
      return await run(api);
    } catch (error) {
      if (!(error instanceof AccountSessionExpired)) throw error;
      if (this.#session === session) this.#forgetSession();
      return;
    }
  }

  #forgetSession() {
    this.#session = undefined;
    this.#link = undefined;
    rmSync(this.#sessionFile, { force: true });
    this.#options.onChange();
  }

  async #exchange(
    service: URL,
    code: string,
    pending: { provider: AccountProvider; state: string; verifier: string },
  ): Promise<StoredSession | undefined> {
    const response = await fetch(new URL(ACCOUNT_AUTH_PATH + DESKTOP_TOKEN_PATH, service), {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: code, state: pending.state, code_verifier: pending.verifier }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = desktopTokenSchema.safeParse(await response.json().catch(() => undefined));
    if (!response.ok || !body.success) return;
    return {
      service: service.origin,
      token: body.data.token,
      account: body.data.user,
      provider: pending.provider,
    };
  }

  async #linkEnvironment(service: URL, session: StoredSession) {
    try {
      const status = await this.#options.environment.link(service, session.token);
      this.#linked = status.linked;
      this.#link = linkResult(status);
    } catch (error: unknown) {
      console.error(error);
      this.#link = { outcome: "failed" };
    }
  }

  /** Companion 报告的账号链接；读不到（正在重启）时沿用上次读到的。 */
  async #readLinked(): Promise<EnvironmentLinked> {
    try {
      const status = await this.#options.environment.linkStatus(
        AbortSignal.timeout(LINK_STATUS_TIMEOUT_MS),
      );
      this.#linked = status.linked;
    } catch {
      // Companion 不在服务：下次再读，这次按上次读到的。
    }
    return this.#linked ?? null;
  }

  /** 环境挂在当前服务的账号上且没有被解除；与桌面是否有会话无关。 */
  async #linkedWithoutSession(service: URL): Promise<boolean> {
    return (await this.#readLinked())?.service === service.origin;
  }

  /** 重启后没有本次登记结果：以环境记下的链接为准。 */
  async #storedLink(): Promise<LinkResult> {
    const link = await this.#readLinked();
    return {
      outcome:
        link &&
        link.service === this.#session?.service &&
        link.accountId === this.#session.account.id
          ? "linked"
          : "failed",
    };
  }

  async #readProviders(service: URL): Promise<AccountProvider[]> {
    // 离线或服务不可用（probe 不抛错，回报连不上）：仍显示默认登录方式，点击后由浏览器显示错误。
    const probe = await new AccountApi(service, { bearer: () => undefined, redirect: "error" })
      .probe()
      .catch((error: unknown) => {
        console.error(error);
        return undefined;
      });
    const providers = probe?.ok ? probe.metadata.providers.filter(onDesktop) : [];
    return providers.length > 0 ? providers : accountProviderSchema.options.filter(onDesktop);
  }

  /** 第一次登录时才把本 App 注册为深链处理程序，不登录的用户不改系统设置。 */
  #registerProtocol() {
    if (this.#protocolRegistered) return;
    this.#protocolRegistered = true;
    const registered =
      process.defaultApp && process.argv[1]
        ? app.setAsDefaultProtocolClient(DESKTOP_PROTOCOL, process.execPath, [
            resolve(process.argv[1]),
          ])
        : app.setAsDefaultProtocolClient(DESKTOP_PROTOCOL);
    if (!registered) console.error(`Could not register ${DESKTOP_PROTOCOL}: links.`);
  }

  /** 会话用系统钥匙串加密后落盘；系统不支持加密时只保留在内存里。 */
  #readSession(): StoredSession | undefined {
    const service = this.#options.service;
    if (!service || !safeStorage.isEncryptionAvailable()) return;
    try {
      const decrypted = safeStorage.decryptString(readFileSync(this.#sessionFile));
      const parsed = storedSessionSchema.safeParse(JSON.parse(decrypted));
      return parsed.success && parsed.data.service === service.origin ? parsed.data : undefined;
    } catch {
      // 没有保存过、文件损坏或钥匙串变了：按未登录处理。
      return;
    }
  }

  #writeSession(session: StoredSession) {
    if (!safeStorage.isEncryptionAvailable()) return;
    try {
      writeFileSync(this.#sessionFile, safeStorage.encryptString(JSON.stringify(session)), {
        mode: 0o600,
      });
    } catch (error: unknown) {
      console.error(error);
      rmSync(this.#sessionFile, { force: true });
    }
  }
}
