import { randomUUID } from "node:crypto";
import { Agent, request as httpRequest } from "node:http";
import { Readable } from "node:stream";

import {
  issueLocalOwnerToken,
  readLocalCredential,
  type LocalCredential,
} from "@sigo/access/server";
import {
  COMPANION_STATUS_PATH,
  companionStatusSchema,
  type CompanionHolder,
} from "@sigo/environment/contract";
import { z } from "zod";

// 桌面主进程作为本机 Companion 的客户端（ADR-0014）：读状态目录里的本机凭据签一次性 token，
// 在 `POST /api/local/session` 换成本机主人 cookie，之后经 loopback 转发请求。cookie 只留在主进程，
// 不交给渲染进程。不依赖 Electron：工作台 API 契约测试以同一个类驱动「桌面协议」传输。
//
// 转发方式在 SIGO-162 实测后选定为 loopback（ADR-0014「桌面协议怎么转发」）：比 MessagePort 每次多约 0.1 ms，
// 但复用 Companion 唯一一套 HTTP 处理、背压与断开即取消，命令行运行的 Companion 也能同样连上。

/** 等 Companion 可用最多这么久；超过按服务不可用回复。 */
const SERVING_TIMEOUT_MS = 15_000;

/** 拒绝回复里的错误码（Companion 的 JSON `{ error }`）。 */
const refusalSchema = z.object({ error: z.string() });

/**
 * loopback 专用的连接池：显式 Agent 不走环境变量里的代理（`NODE_USE_ENV_PROXY` 只作用于全局 Agent），
 * 长连接省掉每次按键的建连。
 */
const loopbackAgent = new Agent({ keepAlive: true });

/**
 * 经 loopback 发一条请求，回复包成 Web `Response`（流体按需读取）。`signal` 中止或回复流体被取消都销毁连接，
 * Companion 一侧随之看到断开、释放终端流。
 */
export function loopbackFetch(
  url: URL,
  init: { method: string; headers: Record<string, string>; body?: Uint8Array; signal: AbortSignal },
  agent: Agent | false = loopbackAgent,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const headers = { ...init.headers, "Content-Length": String(init.body?.byteLength ?? 0) };
    const outgoing = httpRequest(
      url,
      { method: init.method, headers, agent, signal: init.signal },
      (incoming) => {
        const replyHeaders = new Headers();
        for (const [name, value] of Object.entries(incoming.headers)) {
          if (value === undefined) continue;
          for (const item of Array.isArray(value) ? value : [value])
            replyHeaders.append(name, item);
        }
        const status = incoming.statusCode ?? 502;
        const empty = status === 204 || status === 304 || init.method === "HEAD";
        if (empty) incoming.resume();
        resolve(
          new Response(empty ? null : (Readable.toWeb(incoming) as ReadableStream<Uint8Array>), {
            status,
            statusText: incoming.statusMessage ?? "",
            headers: replyHeaders,
          }),
        );
      },
    );
    outgoing.once("error", (error) =>
      // 复用的空闲长连接已被对端关掉（Companion 刚退出）：请求没有到达，标出来由调用方重试。
      reject(
        outgoing.reusedSocket && isCode(error, "ECONNRESET") ? new StaleConnection(error) : error,
      ),
    );
    // 按键是一两个字节的小包：关掉 Nagle，不等凑包。
    outgoing.setNoDelay(true);
    outgoing.end(init.body);
  });
}

/** Companion 不可用（没在运行、凭据缺失、连不上）：协议回 503。 */
export class CompanionUnavailable extends Error {
  constructor(cause?: unknown) {
    super("Companion unavailable.", { cause });
    this.name = "CompanionUnavailable";
  }
}

export interface CompanionClientOptions {
  stateDirectory: string;
  /**
   * 等到状态目录上有 Companion 在服务（桌面里是 `CompanionHost.whenServing`）；重启期间到达的请求在这里排队。
   * 不设时直接发请求。
   */
  whenServing?: (signal: AbortSignal) => Promise<void>;
}

/** 转发的一条请求：路径必须是字面的 `/api/…`，体是原样字节。 */
export interface CompanionRequest {
  method: string;
  path: string;
  contentType?: string | null;
  body?: Uint8Array;
  signal: AbortSignal;
}

function isCode(error: unknown, code: string) {
  return error instanceof Error && "code" in error && error.code === code;
}

/** 复用的空闲长连接在发出请求时已断开：请求没有到达 Companion。 */
class StaleConnection extends Error {
  constructor(cause: unknown) {
    super("Stale loopback connection.", { cause });
    this.name = "StaleConnection";
  }
}

/**
 * 请求没有送达（Companion 刚退出、端口已换、复用的空闲连接已断）：按新凭据重试一次是安全的。
 * 其余连接错误（请求可能已被处理）不重试。
 */
function undelivered(error: unknown) {
  return error instanceof StaleConnection || isCode(error, "ECONNREFUSED");
}

/** 状态目录上的本机 Companion。凭据按需读取并缓存，Companion 重启（凭据轮换、端口变化）后自动换新。 */
export class CompanionClient {
  readonly #stateDirectory: string;
  readonly #whenServing: (signal: AbortSignal) => Promise<void>;
  #credential: LocalCredential | undefined;

  constructor({ stateDirectory, whenServing }: CompanionClientOptions) {
    this.#stateDirectory = stateDirectory;
    this.#whenServing = whenServing ?? (() => Promise.resolve());
  }

  /**
   * 开一个本机主人会话：每个工作台窗口一个（独立的接管范围），主进程自己的上报另用一个。
   * 会话在 Companion 内存里，重启后失效，下一次请求重新兑换。
   */
  session(): OwnerSession {
    return new OwnerSession(this);
  }

  /** 等 Companion 可用后的本机凭据；`fresh` 时丢掉缓存重读（凭据已轮换或端口已换）。 */
  async credential(signal: AbortSignal, fresh = false): Promise<LocalCredential> {
    const waiting = AbortSignal.any([signal, AbortSignal.timeout(SERVING_TIMEOUT_MS)]);
    try {
      await this.#whenServing(waiting);
    } catch (error: unknown) {
      if (signal.aborted) throw error;
      throw new CompanionUnavailable(error);
    }
    if (fresh || !this.#credential) {
      const read = readLocalCredential(this.#stateDirectory);
      // 内容没变（同一轮 Companion）就保留原对象：各会话按对象认 cookie，不必重新兑换、丢掉接管范围。
      const same =
        read &&
        this.#credential?.secret === read.secret &&
        this.#credential.origin.origin === read.origin.origin;
      if (!same) this.#credential = read;
    }
    if (!this.#credential) throw new CompanionUnavailable();
    return this.#credential;
  }
}

/** 一个本机主人会话：持有 cookie，按需兑换，转发请求。 */
export class OwnerSession {
  #attachmentScope: string | undefined;
  readonly #client: CompanionClient;
  /** 本会话的 cookie 与它对应的凭据；凭据换了 cookie 随之作废。 */
  #cookie: { credential: LocalCredential; value: string } | undefined;

  constructor(client: CompanionClient) {
    this.#client = client;
  }

  /** 每次交接新的 Host 端口都换一个绑定，旧端口凭据不再经此窗口转发。 */
  newHostAttachmentScope(): string {
    this.#attachmentScope = `desktop:${randomUUID()}`;
    return this.#attachmentScope;
  }

  /**
   * 本会话此刻的 cookie（`名=值`）与 Companion 的 origin：数据通道不经主进程转发（SIGO-289），托管时把 cookie
   * 随 MessagePort 交给 Companion，未托管时在 worker 的回环 WebSocket 握手里补上，接管范围与本窗口的 HTTP 请求一致。
   * Companion 重启（凭据或端口已换）时按新凭据重兑一次。
   */
  async owner(signal: AbortSignal): Promise<{ cookie: string; origin: URL }> {
    for (let attempt = 0; ; attempt++) {
      const credential = await this.#client.credential(signal, attempt > 0);
      try {
        const cookie = await this.#redeem(credential, signal, attempt > 0 ? false : loopbackAgent);
        return { cookie, origin: credential.origin };
      } catch (error: unknown) {
        if (signal.aborted) throw error;
        if (attempt === 0) continue;
        throw error instanceof CompanionUnavailable ? error : new CompanionUnavailable(error);
      }
    }
  }

  /**
   * 把一条工作台请求转给 Companion，回复（含流体）原样交回；`signal` 中止或调用方取消回复流体都会断开
   * loopback 连接，Companion 随之释放终端流。Companion 重启后，遇到旧 cookie 或确认请求未送达时，
   * 重读凭据并用新连接重试一次，避免再取到连接池里尚未清理的旧连接。
   */
  async fetch(request: CompanionRequest): Promise<Response> {
    let fresh = false;
    for (let attempt = 0; ; attempt++) {
      const credential = await this.#client.credential(request.signal, fresh);
      let response: Response;
      try {
        response = await this.#send(credential, request, fresh ? false : loopbackAgent);
      } catch (error: unknown) {
        if (request.signal.aborted) throw error;
        if (attempt === 0 && undelivered(error)) {
          fresh = true;
          continue;
        }
        throw new CompanionUnavailable(error);
      }
      if (attempt > 0 || response.status !== 403) return response;
      const refusal = refusalSchema.safeParse(
        await response
          .clone()
          .json()
          .catch(() => undefined),
      );
      if (!refusal.success || refusal.data.error !== "local_owner_required") return response;
      await response.body?.cancel();
      this.#cookie = undefined;
      fresh = true;
    }
  }

  async #send(
    credential: LocalCredential,
    request: CompanionRequest,
    agent: Agent | false,
  ): Promise<Response> {
    const cookie = await this.#redeem(credential, request.signal, agent);
    const origin = credential.origin.origin;
    const headers: Record<string, string> = { Origin: origin, Cookie: cookie };
    if (request.contentType) headers["Content-Type"] = request.contentType;
    if (request.path === "/api/terminal/image-paste" && this.#attachmentScope)
      headers["X-Sigo-Host-Attachment-Scope"] = this.#attachmentScope;
    return loopbackFetch(
      new URL(request.path, origin),
      {
        method: request.method,
        headers,
        ...(request.body && { body: request.body }),
        signal: request.signal,
      },
      agent,
    );
  }

  /** 本会话在这份凭据下的 cookie；还没有就用一次性 token 兑换。 */
  async #redeem(
    credential: LocalCredential,
    signal: AbortSignal,
    agent: Agent | false,
  ): Promise<string> {
    if (this.#cookie?.credential === credential) return this.#cookie.value;
    const origin = credential.origin.origin;
    const reply = await loopbackFetch(
      new URL("/api/local/session", origin),
      {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: new TextEncoder().encode(JSON.stringify({ token: issueLocalOwnerToken(credential) })),
        signal,
      },
      agent,
    );
    await reply.body?.cancel();
    const value = reply.status === 200 ? reply.headers.getSetCookie()[0]?.split(";")[0] : undefined;
    // 兑换失败：凭据文件是上一轮 Companion 留下的，或 Companion 正在退出。
    if (!value) throw new CompanionUnavailable(new Error(`local session ${reply.status}`));
    this.#cookie = { credential, value };
    return value;
  }
}

/**
 * 状态目录上是否已有 Companion 在服务（通常是命令行先起的 sigo）：凭状态目录里的本机凭据经 loopback 以本机主人身份
 * 读它的状态，回报单实例锁的持有者。凭据缺失、连不上、兑换失败或回复不合格都按没有处理（返回 undefined）。
 * 桌面启动时先问这一次，确认在跑就直接作为客户端连它，不起 utility process 去抢锁。
 */
export async function findServingCompanion(
  stateDirectory: string,
  signal: AbortSignal,
): Promise<CompanionHolder | undefined> {
  const session = new CompanionClient({ stateDirectory }).session();
  try {
    const response = await session.fetch({
      method: "POST",
      path: COMPANION_STATUS_PATH,
      contentType: "application/json",
      body: new TextEncoder().encode("{}"),
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    const status = companionStatusSchema.safeParse(await response.json());
    return status.success ? status.data : undefined;
  } catch {
    // 没有在服务的 Companion（或上一轮留下的凭据）：由调用方自己托管。
    return undefined;
  }
}
