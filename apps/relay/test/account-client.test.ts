import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";

import {
  AccountApi,
  AccountSessionExpired,
  GrantRefused,
  StaleSessionError,
} from "@herdbeat/accounts/client";
import { afterEach, describe, test, vi } from "vitest";

import { createTestAccount, seedSigningKey } from "./accounts.ts";
import { createEnvironment, link } from "./environments.ts";
import { startService, type TestService } from "./service.ts";

// Seam 1：Web、手机、桌面共用的 AccountApi 对着真实 Worker（Miniflare + D1）请求。
// 要会话的请求在没有会话或会话失效时一律抛 AccountSessionExpired；代签只在电脑不属于本账号时抛 GrantRefused。

function deviceKey() {
  const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({
    format: "jwk",
  });
  return { kty: "EC" as const, crv: "P-256" as const, x: jwk.x ?? "", y: jwk.y ?? "" };
}

/** 让 AccountApi 的全局 fetch 落到 Miniflare 里的 Worker。 */
function routeFetch(service: TestService) {
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    return service.fetch(url.pathname + url.search, {
      method: init.method ?? "GET",
      headers: Object.fromEntries(new Headers(init.headers)),
      ...(typeof init.body === "string" && { body: init.body }),
    });
  });
}

describe("AccountApi", () => {
  let service: TestService | undefined;
  afterEach(async () => {
    vi.unstubAllGlobals();
    await service?.dispose();
    service = undefined;
  });

  test("有效会话：读账号、我的电脑、账号 JWT，并为自己的电脑代签", async () => {
    service = await startService();
    routeFetch(service);
    const d1 = await service.d1();
    await seedSigningKey(d1);
    const owner = await createTestAccount(d1, { name: "ada" });
    const environment = createEnvironment();
    await link(service, owner, environment);
    const api = new AccountApi(service.origin, { bearer: () => owner.sessionToken });

    assert.equal((await api.readSession())?.user.name, "ada");
    const { environments } = await api.readEnvironments();
    assert.deepEqual(
      environments.map(({ id }) => id),
      [environment.id],
    );
    assert.match(await api.readAccountToken(), /^[\w-]+\.[\w-]+\.[\w-]+$/);
    assert.match(
      await api.requestBootstrapGrant(environment.id, deviceKey()),
      /^[\w-]+\.[\w-]+\.[\w-]+$/,
    );
  });

  test("没有会话或会话失效：要会话的请求都抛 AccountSessionExpired，读账号得到 null", async () => {
    service = await startService();
    routeFetch(service);
    const d1 = await service.d1();
    const expired = await createTestAccount(d1, { expiresInMs: -1000 });
    const environment = createEnvironment();
    for (const bearer of [undefined, expired.sessionToken, "not-a-session"]) {
      const api = new AccountApi(service.origin, { bearer: () => bearer });
      assert.equal(await api.readSession(), null);
      await assert.rejects(api.readEnvironments(), AccountSessionExpired);
      await assert.rejects(api.readAccountToken(), AccountSessionExpired);
      await assert.rejects(
        api.requestBootstrapGrant(environment.id, deviceKey()),
        AccountSessionExpired,
      );
      await assert.rejects(api.decideDevice("ABCDEFGH", "approve"), AccountSessionExpired);
      // 退出时会话已不在，同样视为已退出。
      await api.signOut();
    }
  });

  test("别人的电脑代签被拒：GrantRefused；会话太旧删号：StaleSessionError", async () => {
    service = await startService();
    routeFetch(service);
    const d1 = await service.d1();
    await seedSigningKey(d1);
    const owner = await createTestAccount(d1);
    const other = await createTestAccount(d1);
    // 会话签发于两天前：删号要求重新登录。
    await d1
      .prepare("UPDATE account_sessions SET created_at = ? WHERE token = ?")
      .bind(Date.now() - 2 * 24 * 60 * 60 * 1000, other.sessionToken)
      .run();
    const environment = createEnvironment();
    await link(service, owner, environment);
    const api = new AccountApi(service.origin, { bearer: () => other.sessionToken });
    await assert.rejects(api.requestBootstrapGrant(environment.id, deviceKey()), GrantRefused);
    await assert.rejects(api.deleteAccount(), StaleSessionError);
  });
});
