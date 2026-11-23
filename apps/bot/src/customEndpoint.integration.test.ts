// 自定义端点的服务端面（SIGLA-1996，ADR-0241 §4）：开放开关、地址校验、`/models` 探测、带 tool 的验活与落库。端点由 provider 替身的
// 自定义端点 Host 扮演（`@sigla/bot/testing` 的 FAKE_CUSTOM_*），不打真网。
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { FAKE_CUSTOM_MODELS, fakeApiKey } from "@sigla/model-access/testing";

import { disconnectCredentials } from "../tests/testing/credentialKit";

const ORIGIN = "https://bot.testnet.sigla.pro";
const ALICE = { token: "a".repeat(43) };
const LOCAL_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(42)))}`;
const ENDPOINT = "https://llm.fake-endpoint.dev/v1";
const ROUTER = "https://api.fake-router.dev/v1";

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${ALICE.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

async function setFlag(on: boolean | null) {
  if (on === null) await env.BOT_CONFIG.delete("features");
  else await env.BOT_CONFIG.put("features", JSON.stringify({ v: 1, customEndpoints: on }));
}

function addEndpoint(body: Record<string, unknown>) {
  return call("/custom-endpoints", {
    method: "POST",
    body: { baseUrl: ENDPOINT, apiKey: fakeApiKey("custom", "ok"), models: ["fake-chat"], ...body },
  });
}

async function credentials() {
  return (
    await (
      await call("/credentials")
    ).json<{ credentials: ({ id: string; provider: string } & Record<string, unknown>)[] }>()
  ).credentials;
}

async function errorOf(response: Response) {
  return { status: response.status, ...(await response.json<{ error: string }>()) };
}

beforeAll(async () => {
  const binding = env.CREDENTIAL_KEK as unknown as Record<
    string,
    () => Promise<{ create(value: string): Promise<string> }>
  >;
  const admin = await binding["SecretsStoreSecret::admin_api"]!();
  await admin.create(LOCAL_KEK).catch(() => undefined);
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
  await setFlag(true);
});

afterEach(async () => {
  await setFlag(true);
  await disconnectCredentials(call);
  await setFlag(null);
});

describe("开放开关（缺省关）", () => {
  it.each([null, false])(
    "开关 %s：GET 回 enabled false，加端点 / 探测都 403，不落库",
    async (flag) => {
      await setFlag(flag);
      expect(await (await call("/custom-endpoints")).json()).toEqual({ enabled: false });
      expect(await errorOf(await addEndpoint({}))).toEqual({
        status: 403,
        error: "CUSTOM_ENDPOINTS_DISABLED",
      });
      const discovered = await call("/custom-endpoints/models", {
        method: "POST",
        body: { baseUrl: ENDPOINT, apiKey: fakeApiKey("custom", "ok") },
      });
      expect(await errorOf(discovered)).toEqual({
        status: 403,
        error: "CUSTOM_ENDPOINTS_DISABLED",
      });
      expect(await credentials()).toEqual([]);
    },
  );

  it("开关开：GET 回 enabled true", async () => {
    expect(await (await call("/custom-endpoints")).json()).toEqual({ enabled: true });
  });

  it("开关关掉后：已有端点照常列出，但换 key、把槽新改到端点上都拒", async () => {
    const first = await (
      await addEndpoint({ models: ["fake-chat", "fake-mini"] })
    ).json<{
      credential: { id: string };
    }>();
    const { id } = first.credential;
    await setFlag(false);
    expect(await credentials()).toHaveLength(1);
    const rotated = await call(`/credentials/${id}`, {
      method: "PUT",
      body: { apiKey: fakeApiKey("custom", "ok", "n3wk") },
    });
    expect(await errorOf(rotated)).toEqual({ status: 403, error: "CUSTOM_ENDPOINTS_DISABLED" });
    const mini = { credentialId: id, modelId: "fake-mini" };
    const slots = await call("/model-slots", { method: "PUT", body: { chat: mini, check: mini } });
    expect(await errorOf(slots)).toEqual({ status: 403, error: "CUSTOM_ENDPOINTS_DISABLED" });
  });
});

describe("地址校验：只允许 HTTPS，拒绝 IP 字面量和内网名", () => {
  it.each([
    "http://llm.fake-endpoint.dev/v1",
    "https://1.1.1.1/v1",
    "https://127.0.0.1/v1",
    "https://[::1]/v1",
    "https://localhost:8443/v1",
    "https://metadata.google.internal",
    "https://user:pw@llm.fake-endpoint.dev/v1",
    "not a url",
  ])("%s → 422 ENDPOINT_URL_INVALID，不发请求不落库", async (baseUrl) => {
    expect(await errorOf(await addEndpoint({ baseUrl }))).toEqual({
      status: 422,
      error: "ENDPOINT_URL_INVALID",
    });
    const discovered = await call("/custom-endpoints/models", {
      method: "POST",
      body: { baseUrl, apiKey: fakeApiKey("custom", "ok") },
    });
    expect(await errorOf(discovered)).toEqual({ status: 422, error: "ENDPOINT_URL_INVALID" });
    expect(await credentials()).toEqual([]);
  });
});

describe("探测 /models", () => {
  it("有结果：列出端点的模型", async () => {
    const response = await call("/custom-endpoints/models", {
      method: "POST",
      body: { baseUrl: `${ENDPOINT}/`, apiKey: fakeApiKey("custom", "ok") },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ models: [...FAKE_CUSTOM_MODELS].sort() });
  });

  it.each(["nomodels", "invalid", "redirect", "blocked"] as const)(
    "没有结果（%s）：200 + 空列表，表单转手填，不报错挡路",
    async (scenario) => {
      const response = await call("/custom-endpoints/models", {
        method: "POST",
        body: { baseUrl: ENDPOINT, apiKey: fakeApiKey("custom", scenario) },
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ models: [] });
    },
  );
});

describe("保存：每个模型都过带 tool 的验活，失败不落库", () => {
  it.each([
    ["不支持 tool", { models: ["fake-chat", "fake-notool"] }, "TOOL_UNSUPPORTED"],
    ["key 无效", { apiKey: fakeApiKey("custom", "invalid") }, "INVALID_KEY"],
    [
      "端点回 3xx（不跟随重定向）",
      { apiKey: fakeApiKey("custom", "redirect") },
      "ENDPOINT_REDIRECTED",
    ],
    // 解析到内网 / 解析不了：平台回 530 + error code: 1016（SIGLA-1987 §4）
    ["域名解析到内网", { apiKey: fakeApiKey("custom", "blocked") }, "ENDPOINT_BLOCKED"],
  ])("%s → 422 %s", async (_name, body, error) => {
    expect(await errorOf(await addEndpoint(body))).toEqual({ status: 422, error });
    expect(await credentials()).toEqual([]);
    expect(await (await call("/model-slots")).json()).toEqual({ slots: null });
  });

  it("没有 /models 的端点手填模型也能存（只看验活）", async () => {
    const response = await addEndpoint({ apiKey: fakeApiKey("custom", "nomodels") });
    expect(response.status).toBe(201);
  });
});

describe("端点可多个、一个端点可选多个模型、可作为槽的选项", () => {
  it("第一份凭证用第一个模型填两个槽、切到 byok；第二个端点不动槽；槽可跨端点选它们的任一模型", async () => {
    const added = await addEndpoint({ models: ["fake-chat", "fake-mini"] });
    expect(added.status).toBe(201);
    const { credential: first } = await added.json<{
      credential: { id: string } & Record<string, unknown>;
    }>();
    expect(first).toMatchObject({
      provider: "custom",
      region: null,
      keyLast4: "wxyz",
      status: "ok",
      balance: null,
      endpoint: {
        name: "llm.fake-endpoint.dev",
        baseUrl: ENDPOINT,
        models: ["fake-chat", "fake-mini"],
      },
    });
    expect(JSON.stringify(first)).not.toContain(fakeApiKey("custom", "ok"));
    const firstChoice = { credentialId: first.id, modelId: "fake-chat" };
    expect(await (await call("/model-slots")).json()).toEqual({
      slots: { chat: firstChoice, check: firstChoice },
    });
    expect(await (await call("/model-access")).json()).toMatchObject({ mode: "byok" });

    const second = await (
      await addEndpoint({
        name: "  My router ",
        baseUrl: ROUTER,
        apiKey: fakeApiKey("custom", "ok", "r0ut"),
        models: ["fake-mini"],
      })
    ).json<{ credential: { id: string; endpoint: { name: string } } }>();
    expect(second.credential.endpoint.name).toBe("My router");
    expect(await credentials()).toHaveLength(2);
    expect(await (await call("/model-slots")).json()).toEqual({
      slots: { chat: firstChoice, check: firstChoice },
    });

    const routed = { credentialId: second.credential.id, modelId: "fake-mini" };
    const mini = { credentialId: first.id, modelId: "fake-mini" };
    const slots = await call("/model-slots", {
      method: "PUT",
      body: { chat: mini, check: routed },
    });
    expect(slots.status).toBe(200);
    expect(await slots.json()).toEqual({ slots: { chat: mini, check: routed } });

    // 没选过的模型不是这个端点的选项
    const other = { credentialId: second.credential.id, modelId: "fake-chat" };
    const rejected = await call("/model-slots", {
      method: "PUT",
      body: { chat: other, check: routed },
    });
    expect(await errorOf(rejected)).toEqual({ status: 422, error: "MODEL_NOT_ALLOWED" });
    // 收尾：槽都放回第一个端点，后加的那个才能直接删
    await call("/model-slots", { method: "PUT", body: { chat: firstChoice, check: firstChoice } });
  });
});
