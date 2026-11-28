import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  closeSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";

import { z } from "zod";

// 本机主人（Local owner，ADR-0014）：拿到状态目录里本机凭据的人就是这台电脑的主人。
// Companion 每次启动生成新凭据写进 0600 文件；`sigo start` / `sigo open`（以及同机的其他进程）读它签一次性 token，
// 浏览器在本机页面把 token 兑换成 HttpOnly、SameSite=Strict 的 cookie。会话值由本轮凭据签名，凭据一换（重启）即失效；
// 开发入口（`pnpm dev`，SIGO-161）在 Companion 自动重启间沿用同一份凭据，已打开的页面不用重新兑换。

/** 本机凭据文件名（`$SIGO_STATE_DIR/local-credential.json`，0600）。 */
export const LOCAL_CREDENTIAL_FILE = "local-credential.json";

/** 一次性 token 的有效期。 */
export const LOCAL_TOKEN_TTL_MS: number = 5 * 60_000;

/** 本机主人 cookie 的 Max-Age：凭据随 Companion 重启轮换，会话通常先于它失效。 */
const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

const base64url = /^[A-Za-z0-9_-]+$/;

/** 凭据文件的形状（读回时按外部输入校验）。 */
const storedCredentialSchema = z.object({
  secret: z.string().length(43).regex(base64url),
  origin: z.string().regex(/^http:\/\/127\.0\.0\.1:\d{1,5}$/),
});

/** 本机凭据：签 token 的 secret 与本机工作台地址。 */
export interface LocalCredential {
  /** 32 字节随机 secret，base64url。 */
  secret: string;
  /** 本机工作台的地址（`http://127.0.0.1:<端口>`）。 */
  origin: URL;
}

/**
 * 读本机凭据；文件不存在、内容不合法时返回 undefined（Companion 没在运行或还没写好）。
 * 只有能读状态目录的人（文件 0600、目录 0700）读得到。
 */
export function readLocalCredential(stateDirectory: string): LocalCredential | undefined {
  let text: string;
  try {
    text = readFileSync(join(stateDirectory, LOCAL_CREDENTIAL_FILE), "utf8");
  } catch {
    // 不存在或读不到：按 Companion 没在运行处理。
    return undefined;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = storedCredentialSchema.safeParse(raw);
  return parsed.success
    ? { secret: parsed.data.secret, origin: new URL(parsed.data.origin) }
    : undefined;
}

function tokenMac(secret: string, payload: string): string {
  return createHmac("sha256", Buffer.from(secret, "base64url"))
    .update(`sigo-local-owner-token\0${payload}`)
    .digest("base64url");
}

function sessionMac(secret: string, nonce: string): string {
  return createHmac("sha256", Buffer.from(secret, "base64url"))
    .update(`sigo-local-owner-session\0${nonce}`)
    .digest("base64url");
}

/** 常量时间比较两个 base64url 串。 */
function sameMac(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * 用本机凭据签一个一次性 token（`<到期毫秒>.<随机数>.<HMAC>`）。在任何读得到凭据的进程里都能签，
 * 由 Companion 兑换时核对：HMAC、到期时间与「只兑换一次」。
 */
export function issueLocalOwnerToken(
  credential: Pick<LocalCredential, "secret">,
  now: number = Date.now(),
): string {
  const payload = `${now + LOCAL_TOKEN_TTL_MS}.${randomBytes(16).toString("base64url")}`;
  return `${payload}.${tokenMac(credential.secret, payload)}`;
}

/** 带一次性 token 的本机工作台地址；浏览器打开后页面把 token 换成 cookie 并从地址栏清掉。 */
export function localWorkbenchUrl(credential: LocalCredential, token: string): URL {
  const url = new URL("/", credential.origin);
  url.searchParams.set("token", token);
  return url;
}

/**
 * 本机主人 cookie 名：带由状态目录派生的实例标识。浏览器 cookie 只按主机名隔离、不按端口，
 * 同一台电脑上多个本机工作台（多个 worktree、`sigo start`）各用各的名字，互不覆盖。
 */
export function localOwnerCookieName(stateDirectory: string): string {
  const instance = createHash("sha256")
    .update(realpathSync(stateDirectory))
    .digest("hex")
    .slice(0, 24);
  return `sigo_local_${instance}`;
}

const tokenPattern = /^(\d{13})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;
/** 会话值 `<随机数>.<HMAC>`：由本轮凭据签名，Companion 不必记住每个会话。 */
const sessionPattern = /^([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/;

/**
 * Companion 进程里的本机主人认证：持有本轮凭据，兑换一次性 token，签发并核对由此建立的会话。
 * 构造时生成新凭据（开发入口可传入沿用的 secret）；`publish` 写进状态目录后其他进程才能签 token；
 * `close` 让会话失效并删掉自己写的凭据文件。
 */
export class LocalOwnerAuth {
  readonly cookieName: string;
  readonly #stateDirectory: string;
  readonly #secret: string;
  /** 已兑换过的 token 随机数 → 到期时间；过期后清掉（过期 token 本来就兑换不了）。 */
  readonly #redeemed = new Map<string, number>();
  #closed = false;
  #published = false;

  /** `secret` 不设时新生成；设了必须是 32 字节的 base64url（43 个字符），否则抛错。 */
  constructor(stateDirectory: string, secret?: string) {
    if (secret !== undefined && !storedCredentialSchema.shape.secret.safeParse(secret).success)
      throw new Error("Local owner secret must be 43 base64url characters.");
    this.#stateDirectory = stateDirectory;
    this.#secret = secret ?? randomBytes(32).toString("base64url");
    this.cookieName = localOwnerCookieName(stateDirectory);
  }

  /** 本轮凭据（进程内签 token 用，如 `sigo start` 打印地址）。 */
  get credential(): Pick<LocalCredential, "secret"> {
    return { secret: this.#secret };
  }

  /** 把本轮凭据和本机工作台地址写进状态目录（0600，先写临时文件再改名，读者看不到半截内容）。 */
  publish(origin: URL): LocalCredential {
    const credential = { secret: this.#secret, origin: origin.origin };
    const path = join(this.#stateDirectory, LOCAL_CREDENTIAL_FILE);
    const temporary = `${path}.${process.pid}.${randomBytes(6).toString("hex")}`;
    const fd = openSync(temporary, "wx", 0o600);
    try {
      writeSync(fd, JSON.stringify(credential));
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, path);
    this.#published = true;
    return { secret: this.#secret, origin: new URL(origin.origin) };
  }

  /** 签一个一次性 token。 */
  issueToken(now: number = Date.now()): string {
    return issueLocalOwnerToken(this.credential, now);
  }

  /**
   * 兑换一次性 token：HMAC 对、未过期、没兑换过才建一个新会话并返回会话值，否则返回 undefined。
   * 每次兑换都是新会话（新标签页、新窗口各自独立接管）。
   */
  redeem(token: unknown, now: number = Date.now()): string | undefined {
    if (typeof token !== "string") return undefined;
    const match = tokenPattern.exec(token);
    if (!match) return undefined;
    const [, expiresText = "", nonce = "", mac = ""] = match;
    if (this.#closed || !sameMac(mac, tokenMac(this.#secret, `${expiresText}.${nonce}`)))
      return undefined;
    const expires = Number(expiresText);
    if (expires <= now || expires > now + LOCAL_TOKEN_TTL_MS) return undefined;
    for (const [used, until] of this.#redeemed) if (until <= now) this.#redeemed.delete(used);
    if (this.#redeemed.has(nonce)) return undefined;
    this.#redeemed.set(nonce, expires);
    const sessionNonce = randomBytes(16).toString("base64url");
    return `${sessionNonce}.${sessionMac(this.#secret, sessionNonce)}`;
  }

  /** 从 Cookie 请求头里读本实例的本机主人会话；有效才返回。 */
  session(cookieHeader: string | undefined): string | undefined {
    const value = cookieHeader
      ?.split(";")
      .map((cookie) => cookie.trim())
      .find((cookie) => cookie.startsWith(this.cookieName + "="))
      ?.slice(this.cookieName.length + 1);
    return value && this.has(value) ? value : undefined;
  }

  /** 会话是否仍有效：本轮凭据签的、本实例还没关闭。 */
  has(session: string): boolean {
    const match = sessionPattern.exec(session);
    if (this.#closed || !match) return false;
    const [, nonce = "", mac = ""] = match;
    return sameMac(mac, sessionMac(this.#secret, nonce));
  }

  /** 建立会话的 Set-Cookie 值。 */
  setCookie(session: string): string {
    return `${this.cookieName}=${session}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MAX_AGE_SECONDS}`;
  }

  /** 让全部会话失效，并删掉自己写的凭据文件（文件已被下一轮覆盖时不动）。 */
  close(): void {
    this.#closed = true;
    if (!this.#published) return;
    this.#published = false;
    if (readLocalCredential(this.#stateDirectory)?.secret !== this.#secret) return;
    try {
      unlinkSync(join(this.#stateDirectory, LOCAL_CREDENTIAL_FILE));
    } catch {
      // 已被删掉：目标状态已达成。
    }
  }
}
