import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { afterEach, describe, test } from "vitest";

import { createTestAccount, seedSigningKey } from "./accounts.ts";
import { fakeGitHub, GITHUB_AUTHORIZE_URL } from "./fake-github.ts";
import { CookieJar, startService, type TestService } from "./service.ts";

// Seam 1：手机用 @better-auth/expo 登录。App 内 fetch 发起 sign-in/social（带 expo-origin），系统浏览器经
// expo-authorization-proxy 去 GitHub，回调后服务把会话 Set-Cookie 放进 `sigo://` 深链交回 App；
// 会话 token（Set-Cookie 里的值）当 Bearer 读「我的电脑」和账号 JWT，账号 JWT 以 App 的来源开中继隧道。

const MOBILE_ORIGIN = "sigo://";
const CALLBACK = "sigo://auth";
const RELAY_PROTOCOL = "sigo-v1";

/** App 侧 fetch（expoClient 的行为）：带 expo-origin，不带浏览器 Origin，cookie 存在 App 自己的罐子里。 */
async function startFromApp(service: TestService, app: CookieJar) {
  const response = await service.fetch("/api/auth/sign-in/social", {
    method: "POST",
    headers: { "Content-Type": "application/json", "expo-origin": MOBILE_ORIGIN },
    body: JSON.stringify({ provider: "github", callbackURL: CALLBACK }),
  });
  app.store(response);
  return { status: response.status, body: (await response.json()) as { url?: string } };
}

/** 系统浏览器：打开 expo-authorization-proxy → GitHub 授权 → 回调，返回最后跳回 App 的地址。 */
async function followInBrowser(
  service: TestService,
  github: ReturnType<typeof fakeGitHub>,
  authorizationURL: string,
) {
  const browser = new CookieJar();
  const proxy = await service.fetch(
    `/api/auth/expo-authorization-proxy?${new URLSearchParams({ authorizationURL })}`,
  );
  assert.equal(proxy.status, 302);
  browser.store(proxy);
  const authorize = new URL(proxy.headers.get("location") ?? "");
  assert.equal(authorize.origin + authorize.pathname, GITHUB_AUTHORIZE_URL);
  const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "");
  callback.searchParams.set("code", github.authorize());
  callback.searchParams.set("state", authorize.searchParams.get("state") ?? "");
  const response = await service.fetch(callback.pathname + callback.search, {
    headers: { cookie: browser.header() },
  });
  assert.equal(response.status, 302);
  return new URL(response.headers.get("location") ?? "");
}

/** 深链 `cookie` 参数是服务的 Set-Cookie 原文；会话 token 是其中 session_token 的值。 */
function sessionToken(setCookie: string) {
  const match = /(?:^|[\s,;])(?:__Secure-)?better-auth\.session_token=([^;,\s]+)/.exec(setCookie);
  assert.ok(match?.[1], setCookie);
  return decodeURIComponent(match[1]);
}

describe("手机登录（@better-auth/expo）", () => {
  let service: TestService | undefined;
  afterEach(async () => {
    await service?.dispose();
    service = undefined;
  });

  test("GitHub 登录后深链带回会话，App 凭它读「我的电脑」并换账号 JWT", async () => {
    const github = fakeGitHub();
    service = await startService({ outbound: github.outbound });
    const app = new CookieJar();
    const started = await startFromApp(service, app);
    assert.equal(started.status, 200);
    assert.ok(started.body.url);

    const back = await followInBrowser(service, github, started.body.url);
    assert.equal(back.protocol + "//" + back.host + back.pathname, CALLBACK);
    const bearer = sessionToken(back.searchParams.get("cookie") ?? "");

    const session = await service.fetch("/api/auth/get-session", {
      headers: { Authorization: `Bearer ${bearer}` },
    });
    assert.equal(((await session.json()) as { user: { name: string } }).user.name, "Ada Lovelace");
    const environments = await service.fetch("/v1/account/environments", {
      headers: { Authorization: `Bearer ${bearer}` },
    });
    assert.equal(environments.status, 200);
    const token = await service.fetch("/api/auth/token", {
      headers: { Authorization: `Bearer ${bearer}` },
    });
    assert.equal(token.status, 200);
  });

  test("登录完成后的落点只能是受信的 App scheme", async () => {
    service = await startService({ outbound: fakeGitHub().outbound });
    const response = await service.fetch("/api/auth/sign-in/social", {
      method: "POST",
      headers: { "Content-Type": "application/json", "expo-origin": MOBILE_ORIGIN },
      body: JSON.stringify({ provider: "github", callbackURL: "evilapp://auth" }),
    });
    assert.equal(response.status, 403);
  });
});

describe("App 以自己的来源开中继隧道", () => {
  let service: TestService | undefined;
  afterEach(async () => {
    await service?.dispose();
    service = undefined;
  });

  async function upgrade(path: string, origin: string, token: string) {
    assert.ok(service);
    const response = await service.miniflare.dispatchFetch(new URL(path, service.origin).href, {
      headers: {
        Upgrade: "websocket",
        "Sec-WebSocket-Protocol": `${RELAY_PROTOCOL}, ${token}`,
        Origin: origin,
      },
    });
    response.webSocket?.accept();
    response.webSocket?.close(1000);
    return response.status;
  }

  test("App 来源（手机、桌面工作台）放行；其他网页来源仍被拒", async () => {
    service = await startService();
    const d1 = await service.d1();
    await seedSigningKey(d1);
    const owner = await createTestAccount(d1);
    const environmentId = randomUUID();
    await d1
      .prepare(
        "INSERT INTO environment_links (environment_id, account_id, public_key, name, linked_at) VALUES (?, ?, ?, ?, ?)",
      )
      .bind(environmentId, owner.accountId, "A".repeat(87), "vps-tokyo", Date.now())
      .run();
    const jwt = (await (
      await service.fetch("/api/auth/token", {
        headers: { Authorization: `Bearer ${owner.sessionToken}` },
      })
    ).json()) as { token: string };
    const path = `/v1/environments/${environmentId}/browser`;
    // 环境不在线时 DO 回 503；能走到 DO 就说明 Worker 的来源与账号检查已放行。
    assert.notEqual(await upgrade(path, MOBILE_ORIGIN, jwt.token), 403);
    // 桌面工作台渲染进程复用 Web 的中继客户端（SIGO-167），来源是工作台协议页面的规范 origin。
    assert.notEqual(await upgrade(path, "sigo-local://workbench", jwt.token), 403);
    // 只放行这一个规范串：主进程不再开中继连接，旧的深链来源同样拒绝；同 scheme 的其他主机、带端口或路径、
    // 大小写变体都不算。
    for (const origin of [
      "https://evil.test",
      "sh.sigo.desktop://",
      "sigo-local://",
      "sigo-local://evil",
      "sigo-local://workbench.evil",
      "sigo-local://workbench:443",
      "sigo-local://workbench/",
      "SIGO-LOCAL://workbench",
    ])
      assert.equal(await upgrade(path, origin, jwt.token), 403, origin);
  });
});
