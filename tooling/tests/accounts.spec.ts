import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

import { expect, test, type Page } from "@playwright/test";
import { Miniflare } from "miniflare";

import { fakeGitHub, GITHUB_AUTHORIZE_URL } from "../../apps/relay/test/fake-github.ts";
import { startService, type TestService } from "../../apps/relay/test/service.ts";

// Web 账号登录：独立托管的 Web 站点 + 本地 Worker（账号服务），GitHub 由替身扮演，不走真实 OAuth。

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
async function routeGitHub(page: Page, github: ReturnType<typeof fakeGitHub>, approve = true) {
  await page.route("**/v1/web/sign-in/github", async (route) => {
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

let webHost: Miniflare | undefined;
let service: TestService | undefined;

test.afterEach(async () => {
  await service?.dispose();
  await webHost?.dispose();
  service = undefined;
  webHost = undefined;
});

async function start(github: ReturnType<typeof fakeGitHub>) {
  webHost = new Miniflare({
    modules: true,
    script: "export default { fetch(request, env) { return env.ASSETS.fetch(request); } };",
    assets: {
      directory: fileURLToPath(new URL("../../apps/web/dist", import.meta.url)),
      binding: "ASSETS",
    },
    host: "127.0.0.1",
  });
  const webOrigin = (await webHost.ready).origin;
  const port = await freePort();
  service = await startService({
    origin: `http://127.0.0.1:${port}`,
    port,
    webOrigin,
    outbound: github.outbound,
  });
  const entry = new URL("/", webOrigin);
  entry.searchParams.set("service", service.origin.origin);
  return entry.href;
}

test("Web 用 GitHub 登录后看到空的「我的电脑」，刷新仍保持登录，退出后会话失效", async ({
  page,
}) => {
  const github = fakeGitHub();
  const entry = await start(github);
  await routeGitHub(page, github);

  await page.goto(entry);
  await expect(page.getByRole("heading", { name: "登录 Herdbeat" })).toBeVisible();
  await expect(page.getByRole("button", { name: "使用 Google 继续" })).toBeVisible();
  await page.getByRole("button", { name: "使用 GitHub 继续" }).click();

  await expect(page.getByRole("heading", { name: "我的电脑" })).toBeVisible();
  await expect(page.getByRole("banner")).toContainText("Ada Lovelace");
  await expect(page.getByRole("region", { name: "电脑列表" })).toHaveText(
    "还没有电脑挂到这个账号。",
  );
  // 一次性 token 不留在地址栏。
  expect(new URL(page.url()).hash).toBe("");

  await page.reload();
  await expect(page.getByRole("heading", { name: "我的电脑" })).toBeVisible();
  const token = await page.evaluate(
    (key) => localStorage.getItem(key),
    `herdbeat-account:${service!.origin.origin}`,
  );
  expect(token).toBeTruthy();

  await page.getByRole("button", { name: "退出登录" }).click();
  await expect(page.getByRole("heading", { name: "登录 Herdbeat" })).toBeVisible();
  const session = await service!.fetch("/api/auth/get-session", {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(await session.json()).toBeNull();
  await page.reload();
  await expect(page.getByRole("heading", { name: "登录 Herdbeat" })).toBeVisible();
});

test("在 GitHub 取消授权后回到登录页并提示重试", async ({ page }) => {
  const github = fakeGitHub();
  const entry = await start(github);
  await routeGitHub(page, github, false);

  await page.goto(entry);
  await page.getByRole("button", { name: "使用 GitHub 继续" }).click();
  await expect(page.getByText("登录没有完成，请重试。")).toBeVisible();
  await expect(page.getByRole("heading", { name: "登录 Herdbeat" })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
});
