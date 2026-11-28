import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

import { expect, type Page } from "@playwright/test";
import { Miniflare } from "miniflare";

import { fakeGitHub, GITHUB_AUTHORIZE_URL } from "../../apps/relay/test/fake-github.ts";
import { startService, type TestService } from "../../apps/relay/test/service.ts";
import { webAssetConfig } from "./web-assets-config.ts";

// 账号路径的浏览器夹具：独立托管的 Web 站点 + 本地 Worker（账号服务），GitHub 由替身扮演，不走真实 OAuth。

async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (!address || typeof address === "string") throw new Error("No free port.");
  return address.port;
}

/**
 * 模拟用户在 GitHub 授权页点「授权」或「取消」。Playwright 不拦截重定向链里的后续请求，
 * 所以在服务的登录入口处取到它的响应（含 OAuth state cookie），把去 GitHub 的跳转直接改写成回调。
 */
export async function routeGitHub(
  page: Page,
  github: ReturnType<typeof fakeGitHub>,
  approve = true,
) {
  // 本机工作台页面登录时起点带 `?origin=`（落回本机页面），一并拦下。
  await page.route(/\/v1\/web\/sign-in\/github(?:\?.*)?$/, async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    const authorize = new URL(response.headers()["location"] ?? "");
    expect(authorize.origin + authorize.pathname).toBe(GITHUB_AUTHORIZE_URL);
    const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "");
    callback.searchParams.set("state", authorize.searchParams.get("state") ?? "");
    if (approve) callback.searchParams.set("code", github.authorize());
    else callback.searchParams.set("error", "access_denied");
    await route.fulfill({ response, headers: { ...response.headers(), location: callback.href } });
  });
  // 兜底：任何真实 GitHub 请求都视为测试失误。
  await page.route("https://github.com/**", (route) => route.abort());
}

/**
 * 在 127.0.0.1 的空闲端口上起一个账号服务（「自建服务」）。`declaredOrigin` 模拟把
 * SIGO_SERVICE_ORIGIN 配成别的地址；返回实际可访问的地址 `address`。
 */
export async function startLocalService(options: {
  webOrigin: string;
  github?: ReturnType<typeof fakeGitHub>;
  bindings?: Record<string, string>;
  persistRoot?: string;
  declaredOrigin?: string;
}): Promise<{ service: TestService; address: URL }> {
  const port = await freePort();
  const address = new URL(`http://127.0.0.1:${port}`);
  const service = await startService({
    origin: options.declaredOrigin ?? address.origin,
    port,
    webOrigin: options.webOrigin,
    ...(options.github && { outbound: options.github.outbound }),
    ...(options.bindings && { bindings: options.bindings }),
    ...(options.persistRoot && { persistRoot: options.persistRoot }),
  });
  return { service, address };
}

export interface AccountSite {
  service: TestService;
  /** 静态托管的 Web origin。 */
  webOrigin: string;
  /** Web 入口（「我的电脑」，未登录时去登录页）：`${Web}/?service=<服务 origin>`。 */
  entry: string;
  dispose(): Promise<void>;
}

export async function startAccountSite(
  options: {
    github?: ReturnType<typeof fakeGitHub>;
    bindings?: Record<string, string>;
    persistRoot?: string;
  } = {},
): Promise<AccountSite> {
  const webHost = new Miniflare({
    modules: true,
    script: "export default { fetch(request, env) { return env.ASSETS.fetch(request); } };",
    assets: {
      directory: fileURLToPath(new URL("../../apps/web/dist", import.meta.url)),
      binding: "ASSETS",
      // 与官方站点同一份配置（读 apps/web/wrangler.jsonc）：path 路由对应不到文件时回退 SPA 壳。
      assetConfig: webAssetConfig(),
    },
    host: "127.0.0.1",
  });
  const webOrigin = (await webHost.ready).origin;
  const { service } = await startLocalService({ webOrigin, ...options });
  const entry = new URL("/", webOrigin);
  entry.searchParams.set("service", service.origin.origin);
  return {
    service,
    webOrigin,
    entry: entry.href,
    async dispose() {
      await service.dispose();
      await webHost.dispose();
    },
  };
}

/** 让页面以指定账号会话打开：把 Bearer 预置进 localStorage（与 Web 登录后保存的位置相同）。 */
export async function signInAs(page: Page, service: TestService, sessionToken: string) {
  await page.addInitScript(([key, token]) => localStorage.setItem(key, token), [
    `sigo-account:${service.origin.origin}`,
    sessionToken,
  ] as const);
}
