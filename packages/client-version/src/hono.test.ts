import { Hono } from "hono";
import { cors } from "hono/cors";
import { describe, expect, it } from "vitest";

import { clientVersionGate, type ClientVersionGateBindings } from "./hono";
import type { ClientVersionPolicy } from "./policy";

const policy: ClientVersionPolicy = {
  mainnet: { ios: "2.0.0", android: "2.0.0", desktop: "2.0.0" },
  testnet: { ios: "1.2.0", android: "1.0.0", desktop: "1.0.5" },
};

function app() {
  return new Hono<{ Bindings: ClientVersionGateBindings }>()
    .use("*", cors({ origin: "https://testnet.sigla.pro" }))
    .use(
      "*",
      clientVersionGate({
        policy,
        exempt: [
          { path: "/version", reason: "发布探针" },
          { path: "/v1/connect/", reason: "OAuth 顶层跳转" },
          { path: "/groups/*/media/", reason: "<img> 直读" },
        ],
      }),
    )
    .get("/version", (c) => c.json({ ok: true }))
    .get("/v1/me", (c) => c.json({ ok: true }))
    .get("/v1/connect/callback", (c) => c.text("ok"))
    .get("/v1/connected", (c) => c.json({ ok: true }))
    .get("/groups/:g/media/*", (c) => c.text("img"))
    .get("/groups/:g/x/media/*", (c) => c.text("img"));
}

const TESTNET: ClientVersionGateBindings = {
  CLIENT_VERSION_NETWORK: "testnet",
  SIGLA_RELEASE: "19000000100",
  SIGLA_PREV_RELEASE: "19000000050",
};

async function call(path: string, env: ClientVersionGateBindings, init: RequestInit = {}) {
  const response = await app().request(path, init, env);
  return { status: response.status, body: await response.json().catch(() => null), response };
}

const withVersion = (value: string): RequestInit => ({
  headers: { "X-Sigla-App-Version": value },
});

describe("clientVersionGate", () => {
  it("等于 / 高于线放行", async () => {
    expect((await call("/v1/me", TESTNET, withVersion("ios/1.2.0"))).status).toBe(200);
    expect((await call("/v1/me", TESTNET, withVersion("ios/1.10.0"))).status).toBe(200);
    expect((await call("/v1/me", TESTNET, withVersion("desktop/1.0.5"))).status).toBe(200);
  });

  it("低于线 → 426 + { error, platform, minVersion }，按 Worker 的网络取线", async () => {
    const low = await call("/v1/me", TESTNET, withVersion("ios/1.1.9"));
    expect(low.status).toBe(426);
    expect(low.body).toEqual({
      error: "CLIENT_VERSION_UNSUPPORTED",
      platform: "ios",
      minVersion: "1.2.0",
    });
    expect(low.response.headers.get("Cache-Control")).toBe("no-store");
    const mainnet = await call(
      "/v1/me",
      { CLIENT_VERSION_NETWORK: "mainnet" },
      withVersion("ios/1.2.0"),
    );
    expect(mainnet.body).toMatchObject({ platform: "ios", minVersion: "2.0.0" });
  });

  it("不带头 / 形状不对 → 426（platform、minVersion 为 null）", async () => {
    for (const init of [{}, withVersion("ios/latest"), withVersion("watch/1.0.0")]) {
      const result = await call("/v1/me", TESTNET, init);
      expect(result.status).toBe(426);
      expect(result.body).toEqual({
        error: "CLIENT_VERSION_UNSUPPORTED",
        platform: null,
        minVersion: null,
      });
    }
  });

  it("WS 握手用查询参数 sigla_app", async () => {
    expect((await call("/v1/me?sigla_app=ios%2F1.2.0", TESTNET)).status).toBe(200);
    expect((await call("/v1/me?sigla_app=ios%2F1.0.0", TESTNET)).status).toBe(426);
  });

  it("豁免：/version 精确命中、/v1/connect/ 前缀命中；相似前缀不放行", async () => {
    expect((await call("/version", TESTNET)).status).toBe(200);
    expect((await call("/v1/connect/callback", TESTNET)).status).toBe(200);
    expect((await call("/v1/connected", TESTNET)).status).toBe(426);
    expect((await call("/groups/g1/media/m1/0", TESTNET)).status).toBe(200);
    expect((await call("/groups/g1/x/media/m1", TESTNET)).status).toBe(426);
  });

  it("web：上一次发布及之后放行，更旧的 426；web/dev、无上一次序号、上一次序号不小于本次都不设线", async () => {
    expect((await call("/v1/me", TESTNET, withVersion("web/19000000100"))).status).toBe(200);
    expect((await call("/v1/me", TESTNET, withVersion("web/19000000050"))).status).toBe(200);
    const stale = await call("/v1/me", TESTNET, withVersion("web/19000000049"));
    expect(stale.status).toBe(426);
    expect(stale.body).toMatchObject({ platform: "web", minVersion: "19000000050" });
    expect((await call("/v1/me", TESTNET, withVersion("web/dev"))).status).toBe(200);
    expect(
      (
        await call(
          "/v1/me",
          { CLIENT_VERSION_NETWORK: "testnet", SIGLA_RELEASE: "19000000100" },
          withVersion("web/19000000001"),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await call(
          "/v1/me",
          {
            CLIENT_VERSION_NETWORK: "testnet",
            SIGLA_RELEASE: "19000000050",
            SIGLA_PREV_RELEASE: "19000000100",
          },
          withVersion("web/19000000050"),
        )
      ).status,
    ).toBe(200);
    expect(
      (await call("/v1/me", { CLIENT_VERSION_NETWORK: "testnet" }, withVersion("web/1"))).status,
    ).toBe(200);
  });

  it("CORS 预检不拦；426 带 CORS 头（浏览器才读得到体）", async () => {
    const preflight = await app().request(
      "/v1/me",
      {
        method: "OPTIONS",
        headers: {
          Origin: "https://testnet.sigla.pro",
          "Access-Control-Request-Method": "GET",
        },
      },
      TESTNET,
    );
    expect(preflight.status).toBe(204);
    const blocked = await call("/v1/me", TESTNET, {
      headers: { Origin: "https://testnet.sigla.pro", "X-Sigla-App-Version": "ios/1.0.0" },
    });
    expect(blocked.status).toBe(426);
    expect(blocked.response.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://testnet.sigla.pro",
    );
  });

  it("没配 / 配 off = 闸不启用；配错值 = 抛", async () => {
    expect((await call("/v1/me", {})).status).toBe(200);
    expect((await call("/v1/me", { CLIENT_VERSION_NETWORK: "off" })).status).toBe(200);
    expect((await call("/v1/me", { CLIENT_VERSION_NETWORK: "staging" })).status).toBe(500);
  });
});
