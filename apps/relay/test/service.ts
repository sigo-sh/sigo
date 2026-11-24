// Seam 1 夹具：用 Miniflare 跑已构建的 Worker（apps/relay/dist），绑定一个全新 D1 并套用已提交迁移。
// 配置从 wrangler.jsonc 读取，测试与部署共用同一份 compatibility 设置和 binding。
// 外发请求（GitHub OAuth 等）全部经 outbound 替身，测试不依赖网络。
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { Miniflare, type MiniflareOptions } from "miniflare";
import { unstable_getMiniflareWorkerOptions } from "wrangler";

import { applyMigrations } from "./d1.ts";

const workerScript = fileURLToPath(new URL("../dist/index.js", import.meta.url).href);
const wranglerConfig = fileURLToPath(new URL("../wrangler.jsonc", import.meta.url).href);

/** 测试服务的 better-auth 密钥；只用于测试，签名钥按它加密存库。 */
export const TEST_AUTH_SECRET = "herdbeat-test-secret-0123456789abcdef";

export interface ServiceOptions {
  /** Worker 对外的 origin；Seam 1 用虚拟 https origin，浏览器测试传真实监听地址。 */
  origin?: string;
  webOrigin?: string;
  /** 固定监听端口（浏览器测试需要）；不传则只能用 dispatchFetch。 */
  port?: number;
  /** 拦截 Worker 的所有外发请求，例如 GitHub 的 token 与用户接口。 */
  outbound?: (request: Request) => Response | Promise<Response>;
  /** 追加或覆盖 Worker 变量，例如去掉某个登录方式的凭据。 */
  bindings?: Record<string, string>;
  /** 把 D1 与 DO 落盘到这里；给了才能 `restart()` 并保留数据。 */
  persistRoot?: string;
}

export interface ServiceRequest {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** 客户端 IP，按 Cloudflare 边缘的方式写进 cf-connecting-ip。 */
  ip?: string;
}

export interface TestService {
  origin: URL;
  webOrigin: string;
  /** 以指定客户端 IP（cf-connecting-ip）请求 Worker，不跟随重定向。 */
  fetch(path: string, init?: ServiceRequest): Promise<Response>;
  d1(): ReturnType<Miniflare["getD1Database"]>;
  readonly miniflare: Miniflare;
  /**
   * 模拟中继重启：停掉 workerd 再在同一端口、同一份落盘数据上重新起，所有 WebSocket 都会断开。
   * `whileDown` 在停机期间执行，用来断言中继不在时的行为。
   */
  restart(whileDown?: () => Promise<void>): Promise<void>;
  dispose(): Promise<void>;
}

/** 默认的 OAuth 应用凭据；值本身无意义，只要求非空。 */
export const TEST_PROVIDER_BINDINGS: Record<string, string> = {
  GITHUB_CLIENT_ID: "test-github-client",
  GITHUB_CLIENT_SECRET: "test-github-secret",
  GOOGLE_CLIENT_ID: "test-google-client",
  GOOGLE_CLIENT_SECRET: "test-google-secret",
};

/**
 * 已构建 Worker 的 Miniflare 选项：binding、compatibility 设置取自 wrangler.jsonc，脚本取 dist。
 * 显式列出单文件模块，避免 Miniflare 静态扫描 better-auth 里的变量动态 import
 *（只在 node:sqlite 分支才执行，Workers 部署不受影响）。Playwright 跨网用例也用它起中继。
 */
export function relayWorkerOptions() {
  const { workerOptions } = unstable_getMiniflareWorkerOptions(wranglerConfig);
  return {
    ...workerOptions,
    name: "herdbeat-relay",
    modules: [
      { type: "ESModule" as const, path: workerScript, contents: readFileSync(workerScript) },
    ],
  };
}

export async function startService(options: ServiceOptions = {}): Promise<TestService> {
  const origin = new URL(options.origin ?? "https://service.test");
  const webOrigin = options.webOrigin ?? "https://web.test";
  const config: MiniflareOptions = {
    ...relayWorkerOptions(),
    // 落盘时库名固定，重启后读回同一份数据。
    d1Databases: { DB: options.persistRoot ? "herdbeat" : randomUUID() },
    bindings: {
      HERDBEAT_SERVICE_ORIGIN: origin.origin,
      HERDBEAT_WEB_ORIGIN: webOrigin,
      BETTER_AUTH_SECRET: TEST_AUTH_SECRET,
      ...TEST_PROVIDER_BINDINGS,
      ...options.bindings,
    },
    ...(options.outbound && {
      outboundService: (request: Request) => options.outbound!(request),
    }),
    ...(options.port !== undefined && { host: "127.0.0.1", port: options.port }),
    ...(options.persistRoot && {
      d1Persist: `${options.persistRoot}/d1`,
      durableObjectsPersist: `${options.persistRoot}/do`,
    }),
  };
  let miniflare = new Miniflare(config);
  await miniflare.ready;
  await applyMigrations(await miniflare.getD1Database("DB"));
  return {
    origin,
    webOrigin,
    async fetch(path, init = {}) {
      const { ip = "198.51.100.1", headers = {}, ...rest } = init;
      const response = await miniflare.dispatchFetch(new URL(path, origin).href, {
        ...rest,
        headers: { ...headers, "cf-connecting-ip": ip },
        redirect: "manual",
      });
      // 转成 Node 全局 Response，测试里不混用 Miniflare 的 undici 类型。
      const body = await response.arrayBuffer();
      return new Response(body.byteLength ? body : null, {
        status: response.status,
        headers: [...response.headers],
      });
    },
    d1: () => miniflare.getD1Database("DB"),
    get miniflare() {
      return miniflare;
    },
    async restart(whileDown) {
      if (!options.persistRoot) throw new Error("restart() needs persistRoot.");
      await miniflare.dispose();
      await whileDown?.();
      miniflare = new Miniflare(config);
      await miniflare.ready;
    },
    dispose: () => miniflare.dispose(),
  };
}

/** 收集 Set-Cookie，按浏览器的方式回放成 Cookie 请求头。 */
export class CookieJar {
  private cookies = new Map<string, string>();

  store(response: Response) {
    for (const line of response.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const index = pair.indexOf("=");
      const name = pair.slice(0, index).trim();
      const value = pair.slice(index + 1).trim();
      if (/max-age=0/i.test(line) || !value) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  header() {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }
}
