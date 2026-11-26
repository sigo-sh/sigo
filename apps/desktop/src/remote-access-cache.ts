import type { AccessRefusal } from "@sigo/access/client";

// 桌面转发到账号下另一台电脑时的两份短期记忆（SIGO-97 review A5/A8），都不含渲染进程拿得到的东西：
// - 经中继的材料：账号 JWT 按 TTL 缓存、各电脑的环境公钥按电脑缓存，和 Web 的 remote-connection.ts 一致；
//   每个转发请求不再各打两次账号服务。读失败或转发失败时清掉，下次重读。
// - 被拒：那台电脑拒绝了本机（撤销、拒绝批准、不在账号里）后，一段时间内不再接入；过期或用户手动重试后再试。

/** 账号 JWT 15 分钟过期；提前换新，避免隧道握手时恰好过期。 */
const CREDENTIAL_REFRESH_MS = 10 * 60 * 1000;
/** 读账号服务的上限：缓存的读取由多个请求共用，不跟随某一个请求中止。 */
const ACCOUNT_READ_TIMEOUT_MS = 15_000;
/** 被拒后多久内直接回被拒、不再接入。 */
export const REFUSAL_TTL_MS = 5 * 60 * 1000;

/** 经中继打开另一台电脑要的材料从哪来：桌面账号。未登录、会话失效或账号里没有这台电脑时为 undefined。 */
export interface RelayTargetSource {
  readonly service: URL | undefined;
  relayCredential(signal: AbortSignal): Promise<string | undefined>;
  environmentPin(environmentId: string, signal: AbortSignal): Promise<string | undefined>;
}

export interface RelayTarget {
  service: URL;
  credential: string;
  pin: string;
}

export class RelayTargets {
  readonly #source: RelayTargetSource;
  readonly #now: () => number;
  #credential: { value: Promise<string | undefined>; issuedAt: number } | undefined;
  readonly #pins = new Map<string, Promise<string | undefined>>();

  constructor(source: RelayTargetSource, now: () => number = Date.now) {
    this.#source = source;
    this.#now = now;
  }

  async target(environmentId: string): Promise<RelayTarget | undefined> {
    const { service } = this.#source;
    if (!service) return;
    const [credential, pin] = await Promise.all([
      this.#readCredential(),
      this.#readPin(environmentId),
    ]);
    return credential && pin ? { service, credential, pin } : undefined;
  }

  /** 转发失败（可能是公钥换了、JWT 被吊销）或换账号：清掉这台电脑的公钥和 JWT，下次重读。 */
  forget(environmentId?: string): void {
    this.#credential = undefined;
    if (environmentId === undefined) this.#pins.clear();
    else this.#pins.delete(environmentId);
  }

  #readCredential() {
    const cached = this.#credential;
    if (cached && this.#now() - cached.issuedAt <= CREDENTIAL_REFRESH_MS) return cached.value;
    const value = this.#source.relayCredential(AbortSignal.timeout(ACCOUNT_READ_TIMEOUT_MS));
    const entry = { value, issuedAt: this.#now() };
    this.#credential = entry;
    // 读失败或没登录不缓存，下次重读。
    const drop = () => {
      if (this.#credential === entry) this.#credential = undefined;
    };
    void value.then((credential) => {
      if (!credential) drop();
    }, drop);
    return value;
  }

  #readPin(environmentId: string) {
    const cached = this.#pins.get(environmentId);
    if (cached) return cached;
    const value = this.#source.environmentPin(
      environmentId,
      AbortSignal.timeout(ACCOUNT_READ_TIMEOUT_MS),
    );
    this.#pins.set(environmentId, value);
    const drop = () => {
      if (this.#pins.get(environmentId) === value) this.#pins.delete(environmentId);
    };
    void value.then((pin) => {
      if (!pin) drop();
    }, drop);
    return value;
  }
}

/** 被那台电脑拒绝的记忆：有效期内回同一个原因，过期或手动重试后清掉。 */
export class Refusals {
  readonly #now: () => number;
  readonly #refused = new Map<string, { reason: Refusal; until: number }>();

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  refuse(environmentId: string, reason: Refusal): void {
    this.#refused.set(environmentId, { reason, until: this.#now() + REFUSAL_TTL_MS });
  }

  current(environmentId: string): Refusal | undefined {
    const refused = this.#refused.get(environmentId);
    if (!refused) return;
    if (this.#now() < refused.until) return refused.reason;
    this.#refused.delete(environmentId);
    return;
  }

  clear(environmentId?: string): void {
    if (environmentId === undefined) this.#refused.clear();
    else this.#refused.delete(environmentId);
  }
}

export type Refusal = AccessRefusal | "approval_denied";
