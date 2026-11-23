/**
 * 测试用 Bot runtime（ADR-0323 §5）：壳测试不再 `vi.mock("@sigla/bot")`，而是把它绑到 `botRuntimeSlot`，
 * 让**真 hook** 跑在假 apps/bot 上。
 *
 * 换掉的只有网络：`routes` 按 `"METHOD /path/:param"` 摆 apps/bot 的 HTTP 端点，返回值就是线上 JSON（hook 的真 decoder 照常解码）；
 * 没摆的端点永不落定（查询停在加载中、写操作不回），测试只摆自己要断言的端点。写操作的入参在 `calls` 里断言。
 * 会话凭据恒为 ok、前后台恒可见、不落盘副本。
 *
 * 用法：`const bot = createTestBotRuntime({ routes })`；`bindRuntime(botRuntimeSlot, bot.runtime)`；
 * 测试期间 `const restore = bot.installFetch()`（把 `globalThis.fetch` 指向路由表，`afterEach` 里调 `restore()`）。
 */
import { BOT_API_BASE } from "../contract/base";
import type { BotOwnerSession, BotRuntime } from "../infrastructure/client/botRuntime";

export interface TestBotRequest {
  readonly method: string;
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
  readonly query: URLSearchParams;
  /** JSON 请求体（没有 body 时为 undefined）。 */
  readonly body: unknown;
}

/** 非 200 / 空体应答：`testBotResponse(409, { error: "ALIAS_TAKEN" })`。 */
export class TestBotResponse {
  readonly status: number;
  readonly body: unknown;
  constructor(status: number, body?: unknown) {
    this.status = status;
    this.body = body;
  }
}
export const testBotResponse = (status: number, body?: unknown) =>
  new TestBotResponse(status, body);

/** 线上 JSON 值（带 `TestBotHandler` 的联合才能让内联箭头函数拿到 `request` 的上下文类型）。 */
export type TestBotJson = object | string | number | boolean | null | undefined;
export type TestBotHandler = (request: TestBotRequest) => unknown;
export interface TestBotRuntimeOptions {
  /** `"GET /bots"` / `"PATCH /bots/:botId"` → 线上 JSON（或返回它的函数 / Promise）。 */
  readonly routes?: Readonly<Record<string, TestBotHandler | TestBotJson>>;
  /** 默认 `https://bot.test`。 */
  readonly origin?: string;
}

export interface TestBotRuntime {
  readonly runtime: BotRuntime;
  /** 已命中路由的请求（按发起顺序）。 */
  readonly calls: TestBotRequest[];
  /** 路由表驱动的 `fetch`。 */
  readonly fetch: typeof fetch;
  /** 把 `globalThis.fetch` 指向它，返回还原函数。 */
  readonly installFetch: () => () => void;
}

const patternOf = (route: string) => {
  const [method, path] = route.split(" ") as [string, string];
  const regex = new RegExp(`^${path.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`);
  return { method: method.toUpperCase(), regex };
};

export function createTestBotRuntime(options: TestBotRuntimeOptions = {}): TestBotRuntime {
  const origin = options.origin ?? "https://bot.test";
  const routes = Object.entries(options.routes ?? {}).map(([route, handler]) => ({
    ...patternOf(route),
    handler,
  }));
  const calls: TestBotRequest[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    // 路由表按版本前缀之下的相对路径写（同 Worker 的 v1 子应用，ADR-0319 §3）；不带 `/v1` 的请求一律不命中
    const path = url.pathname.startsWith(`${BOT_API_BASE}/`)
      ? url.pathname.slice(BOT_API_BASE.length)
      : null;
    for (const route of routes) {
      if (path === null) break;
      if (route.method !== method) continue;
      const match = route.regex.exec(path);
      if (match === null) continue;
      const text = await request.text();
      const entry: TestBotRequest = {
        method,
        path,
        params: Object.fromEntries(
          Object.entries(match.groups ?? {}).map(([key, value]) => [
            key,
            decodeURIComponent(value),
          ]),
        ),
        query: url.searchParams,
        body: text === "" ? undefined : (JSON.parse(text) as unknown),
      };
      calls.push(entry);
      const value =
        typeof route.handler === "function"
          ? await (route.handler as TestBotHandler)(entry)
          : route.handler;
      if (value instanceof TestBotResponse) {
        return new Response(value.body === undefined ? null : JSON.stringify(value.body), {
          status: value.status,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(value === undefined ? null : JSON.stringify(value), {
        status: value === undefined ? 204 : 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Promise<never>(() => undefined);
  };
  let counter = 0;
  const runtime: BotRuntime = {
    botOrigin: () => origin,
    readOwnerCredential: () => Promise.resolve({ kind: "ok", accessToken: "test-token" }),
    settleRejectedSession: () => Promise.resolve("cleared"),
    visibility: { isVisible: () => true, subscribe: () => () => undefined },
    randomId: () => `test-id-${(counter += 1)}`,
    threadReplica: null,
    replicaContentFilter: { strip: (message) => message, strippedVersion: -1 },
    homeSnapshot: null,
  };
  return {
    runtime,
    calls,
    fetch: fetchImpl,
    installFetch: () => {
      const previous = globalThis.fetch;
      globalThis.fetch = fetchImpl;
      return () => {
        globalThis.fetch = previous;
      };
    },
  };
}

/** 已就绪的所有者会话（hook 的 `session` 入参）。 */
export function createTestBotOwnerSession(
  overrides: Partial<BotOwnerSession> = {},
): BotOwnerSession {
  return {
    status: "ready",
    apiOrigin: "https://api.test",
    walletAddress: "0x0000000000000000000000000000000000000001",
    userId: "user-1",
    sessionPresent: true,
    signedOutReason: null,
    revision: 1,
    walletEpoch: 1,
    ...overrides,
  };
}
