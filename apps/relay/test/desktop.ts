import assert from "node:assert/strict";

import { GITHUB_AUTHORIZE_URL, type fakeGitHub } from "./fake-github.ts";
import { CookieJar, type TestService } from "./service.ts";

/**
 * 替系统浏览器走一遍桌面登录：打开桌面给出的登录地址 → GitHub 授权 → 回调 → 交接页 → 深链回到桌面。
 * 返回最后一跳的深链地址与浏览器里剩下的 cookie。
 */
export async function followDesktopSignIn(
  service: TestService,
  github: ReturnType<typeof fakeGitHub>,
  signInUrl: string | URL,
) {
  const jar = new CookieJar();
  const url = new URL(signInUrl, service.origin);
  assert.equal(url.origin, service.origin.origin);
  const start = await service.fetch(url.pathname + url.search);
  assert.equal(start.status, 302);
  jar.store(start);
  const authorize = new URL(start.headers.get("location") ?? "");
  assert.equal(authorize.origin + authorize.pathname, GITHUB_AUTHORIZE_URL);
  const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "");
  callback.searchParams.set("code", github.authorize());
  callback.searchParams.set("state", authorize.searchParams.get("state") ?? "");

  let next = callback;
  for (let hop = 0; next.origin === service.origin.origin; hop++) {
    assert.ok(hop < 4, "服务域内重定向过多");
    const response = await service.fetch(next.pathname + next.search, {
      headers: { cookie: jar.header() },
    });
    assert.equal(response.status, 302, `${next.pathname} 应重定向`);
    jar.store(response);
    next = new URL(response.headers.get("location") ?? "", service.origin);
  }
  return { deepLink: next.href, cookies: jar.header() };
}
