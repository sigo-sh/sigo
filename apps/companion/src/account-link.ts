import type { AccountLinkStatus } from "@sigo/environment/contract";
import {
  linkEnvironmentToAccount,
  loadAccountLink,
  loginEnvironment,
  type LinkOutcome,
  type LoginOutcome,
} from "@sigo/environment/server";

// 本机主人「挂到账号」：Companion 走与 `sigo login` 同一个实现，挂上后由调用方按新的链接重连中继。两种入口：
// - 本机页面（SIGO-163）：设备码 → 账号会话 → 用环境身份登记 EnvironmentLink → 退出临时会话；
// - 桌面主进程：带上桌面 PKCE 登录换来的账号会话，直接登记（会话归桌面，不注销）。
// 一次只进行一轮，新的一轮替掉旧的。

type Login = NonNullable<AccountLinkStatus["login"]>;

export interface AccountLinkerOptions {
  stateDirectory: string;
  /** 「我的电脑」里显示的名字，与 `sigo login` 相同（主机名）。 */
  name: string;
  /** Companion 停止时中止进行中的一轮。 */
  signal: AbortSignal;
  /** 挂上了：重连中继。 */
  onLinked(): void;
}

/** 一次登记最多等账号服务这么久。 */
const LINK_TIMEOUT_MS = 10_000;

function finished(login: Pick<Login, "service">, outcome: LoginOutcome | "failed"): Login {
  return {
    state: outcome === "failed" ? outcome : outcome.kind,
    service: login.service,
    userCode: null,
    verificationUri: null,
    expiresAt: null,
    ...(outcome !== "failed" && outcome.kind === "quota_reached" && { quota: outcome.quota }),
  };
}

export class AccountLinker {
  readonly #options: AccountLinkerOptions;
  #login: Login | null = null;
  #round: AbortController | undefined;

  constructor(options: AccountLinkerOptions) {
    this.#options = options;
  }

  status(): AccountLinkStatus {
    const link = loadAccountLink(this.#options.stateDirectory);
    return {
      linked:
        link && !link.unlinkedAt ? { service: link.service, accountId: link.accountId } : null,
      login: this.#login,
    };
  }

  /**
   * 用调用方已有的账号会话登记（桌面主进程）：替掉进行中的一轮，等登记结束后返回状态。
   * 会话只用这一次，不落盘、不注销。
   */
  async link(service: URL, bearer: string): Promise<AccountLinkStatus> {
    const begun = this.#begin();
    const { round } = begun;
    const signal = AbortSignal.any([begun.signal, AbortSignal.timeout(LINK_TIMEOUT_MS)]);
    const login = { service: service.origin };
    this.#login = {
      ...login,
      state: "pending",
      userCode: null,
      verificationUri: null,
      expiresAt: null,
    };
    let outcome: LinkOutcome | "failed";
    try {
      outcome = await linkEnvironmentToAccount({
        service,
        bearer,
        stateDirectory: this.#options.stateDirectory,
        name: this.#options.name,
        signal,
      });
    } catch (error: unknown) {
      // 服务连不上、会话无效或回了不认识的响应：按失败报告，调用方可以重来。
      if (!begun.signal.aborted) console.error(error);
      outcome = "failed";
    }
    if (this.#round === round) this.#login = finished(login, outcome);
    if (outcome !== "failed" && outcome.kind === "linked") this.#options.onLinked();
    return this.status();
  }

  /** 开始新的一轮：中止进行中的那轮；返回这一轮的取消信号（Companion 停止时也取消）。 */
  #begin(): { round: AbortController; signal: AbortSignal } {
    this.#round?.abort();
    const round = new AbortController();
    this.#round = round;
    return { round, signal: AbortSignal.any([this.#options.signal, round.signal]) };
  }

  /** 开始一轮：拿到短码（或这一轮已结束）后返回当前状态，之后在后台等确认。 */
  async start(service: URL): Promise<AccountLinkStatus> {
    const { round, signal } = this.#begin();
    let login: Login = {
      state: "pending",
      service: service.origin,
      userCode: null,
      verificationUri: null,
      expiresAt: null,
    };
    const update = (next: Login) => {
      login = next;
      if (this.#round === round) this.#login = next;
    };
    update(login);
    let resolve: (() => void) | undefined;
    const coded = new Promise<void>((settle) => {
      resolve = settle;
    });
    const done = loginEnvironment({
      service,
      stateDirectory: this.#options.stateDirectory,
      name: this.#options.name,
      signal,
      onCode(code) {
        update({
          ...login,
          userCode: code.user_code,
          verificationUri: code.verification_uri_complete,
          expiresAt: Date.now() + code.expires_in * 1000,
        });
        resolve?.();
      },
    }).then(
      (outcome) => {
        if (signal.aborted) return;
        update(finished(login, outcome));
        if (outcome.kind === "linked") this.#options.onLinked();
      },
      (error: unknown) => {
        if (signal.aborted) return;
        // 服务连不上或回了不认识的响应：页面显示失败，可以重来。
        console.error(error);
        update(finished(login, "failed"));
      },
    );
    await Promise.race([coded, done]);
    return this.status();
  }
}
