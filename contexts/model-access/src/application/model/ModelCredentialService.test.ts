import { generateText } from "ai";
import { describe, expect, it } from "vitest";

import { PresetProviderSchema, type PresetProvider } from "@sigla/agent-tooling";
import { parseKek, type KekRing } from "@sigla/shared-kernel/server";

import { setup } from "../../infrastructure/sqlite/__fixtures__/modelAccessDbHarness";
import { createFakeProviders, fakeApiKey } from "../../testing/fakeProviders";
import { ModelCredentialService, type CredentialWriteResult } from "./ModelCredentialService";

const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function kekSecret(version: number, fill: number): string {
  return `${version}:${btoa(String.fromCharCode(...new Uint8Array(32).fill(fill)))}`;
}

/** adapter 用例覆盖全部 provider：开放开关传全集（产品缺省只开 DeepSeek，见下「provider 开关」）。 */
const ALL_PROVIDERS: readonly PresetProvider[] = PresetProviderSchema.options;

async function harness(
  keks?: KekRing,
  enabledProviders: readonly PresetProvider[] = ALL_PROVIDERS,
) {
  const db = setup();
  const providers = createFakeProviders();
  let ring = keks ?? { current: await parseKek(kekSecret(1, 7)) };
  const statusChanges: string[] = [];
  let outbound: typeof fetch = providers.fetch;
  const service = new ModelCredentialService({
    db: db.repos,
    keks: () => Promise.resolve(ring),
    transport: { fetch: (input, init) => outbound(input, init) },
    onStatusChanged: ({ status }) => statusChanges.push(status),
    enabledProviders,
  });
  return {
    ...db,
    providers,
    service,
    statusChanges,
    rotate: (next: KekRing) => {
      ring = next;
    },
    restoreOutbound: () => {
      outbound = providers.fetch;
    },
    /** 之后所有出站都回这个 HTTP 状态（造「key 在 provider 侧失效」）。 */
    failOutbound: (status: number) => {
      outbound = () =>
        Promise.resolve(
          new Response(JSON.stringify({ error: { type: "authentication_error" } }), {
            status,
            headers: { "content-type": "application/json" },
          }),
        );
    },
  };
}

describe("add（POST /credentials）", () => {
  it("验活：用目录默认模型发一次带 tool 的 max_tokens:1；通过才加密落库，回读只有末 4 位", async () => {
    const { service, providers, repos } = await harness();
    const apiKey = fakeApiKey("anthropic", "ok", "9f3c");
    const result = await service.add(OWNER, {
      provider: "anthropic",
      apiKey,
    });

    expect(result).toMatchObject({
      ok: true,
      credential: { provider: "anthropic", keyLast4: "9f3c", status: "ok", balance: null },
    });
    expect(JSON.stringify(result)).not.toContain(apiKey);
    const [probe] = providers.requests;
    expect(probe).toMatchObject({ provider: "anthropic", path: "/v1/messages" });
    expect(probe?.body).toMatchObject({ model: "claude-sonnet-5-5", max_tokens: 1 });
    expect(probe?.body?.["tools"]).toHaveLength(1);

    const [saved] = repos.modelCredential.list();
    const sealed = repos.modelCredential.getSealedKey(saved!.id);
    expect(sealed?.kekVersion).toBe(1);
    expect(new TextDecoder().decode(sealed?.keyCiphertext)).not.toContain("sk-");
  });

  it("OpenAI 走 Responses API、上限 16", async () => {
    const { service, providers } = await harness();
    const result = await service.add(OWNER, {
      provider: "openai",
      apiKey: fakeApiKey("openai", "ok"),
    });
    expect(result).toMatchObject({ ok: true });
    expect(providers.requests.map((request) => [request.path, request.body?.["model"]])).toEqual([
      ["/v1/responses", "gpt-6.1-sol"],
    ]);
    expect(providers.requests[0]?.body).toMatchObject({ max_output_tokens: 16 });
  });

  it("连接只验目录默认模型一次，两槽都落它", async () => {
    const { service, providers, repos } = await harness();
    const result = await service.add(OWNER, {
      provider: "deepseek",
      apiKey: fakeApiKey("deepseek", "ok"),
    });
    expect(result).toMatchObject({ ok: true });
    const slots = repos.modelSlots.get();
    expect(slots?.chat.modelId).toBe("deepseek-v4-pro");
    expect(slots?.check).toEqual(slots?.chat);
    expect(providers.requests.filter((request) => request.method === "POST")).toHaveLength(1);
  });

  it("请求体带模型字段 → 校验失败：连接不再选模型（SIGLA-1992）", async () => {
    const { service, providers } = await harness();
    const stale = {
      provider: "deepseek",
      apiKey: fakeApiKey("deepseek", "ok"),
      chatModel: "deepseek-flash",
    };
    await expect(service.add(OWNER, stale as never)).rejects.toThrow();
    expect(providers.requests).toEqual([]);
  });

  it("provider 开关（SIGLA-1666 / SIGLA-1670）：未开放的 provider 不发请求、直接 model_not_allowed", async () => {
    const db = setup();
    const providers = createFakeProviders();
    const ring = { current: await parseKek(kekSecret(1, 7)) };
    const service = new ModelCredentialService({
      db: db.repos,
      keks: () => Promise.resolve(ring),
      transport: { fetch: providers.fetch },
    });
    expect(await service.add(OWNER, { provider: "glm", apiKey: fakeApiKey("glm", "ok") })).toEqual({
      ok: false,
      error: "model_not_allowed",
    });
    expect(providers.requests).toEqual([]);
    expect(
      await service.add(OWNER, {
        provider: "deepseek",
        apiKey: fakeApiKey("deepseek", "ok"),
      }),
    ).toMatchObject({ ok: true, credential: { provider: "deepseek" } });
    expect(
      await service.add(OWNER, { provider: "kimi", apiKey: fakeApiKey("kimi", "ok") }),
    ).toMatchObject({ ok: true, credential: { provider: "kimi" } });
  });

  it.each([
    ["anthropic", "invalid", "invalid_key"],
    ["anthropic", "credit", "out_of_credit"],
    ["openai", "credit", "out_of_credit"],
    ["deepseek", "credit", "out_of_credit"],
    ["openrouter", "invalid", "invalid_key"],
    ["openrouter", "credit", "out_of_credit"],
    ["openai", "ratelimit", "rate_limited"],
    ["deepseek", "down", "upstream_error"],
  ] as const)("%s 验活 %s → %s，不保存", async (provider, scenario, error) => {
    const { service, repos } = await harness();
    expect(await service.add(OWNER, { provider, apiKey: fakeApiKey(provider, scenario) })).toEqual({
      ok: false,
      error,
    });
    expect(repos.modelCredential.list()).toEqual([]);
    expect(repos.modelSlots.get()).toBeNull();
  });

  it("换 key：新 key 验活不过不动旧凭证（包括状态），通过才覆盖、录入时间重置，模型槽不动", async () => {
    const { service, repos, advance } = await harness();
    const id = await addedId(
      await service.add(OWNER, {
        provider: "anthropic",
        apiKey: fakeApiKey("anthropic", "ok", "1111"),
      }),
    );
    const slots = repos.modelSlots.get();
    advance(1000);
    const bad = await service.rotate(OWNER, id, { apiKey: fakeApiKey("anthropic", "invalid") });
    expect(bad).toEqual({ ok: false, error: "invalid_key" });
    expect(repos.modelCredential.get(id)).toMatchObject({ keyLast4: "1111", status: "ok" });

    const good = await service.rotate(OWNER, id, {
      apiKey: fakeApiKey("anthropic", "ok", "2222"),
    });
    expect(good).toMatchObject({
      ok: true,
      credential: {
        id,
        keyLast4: "2222",
        createdAt: "2026-10-24T08:00:01.000Z",
        updatedAt: "2026-10-24T08:00:01.000Z",
      },
    });
    expect(repos.modelSlots.get()).toEqual(slots);
    expect(await service.rotate(OWNER, "missing", { apiKey: fakeApiKey("anthropic", "ok") })).toBe(
      null,
    );
  });

  it("换 key 用这份凭证正在用的模型验活（两槽不同就各验一次）", async () => {
    const { service, providers, repos } = await harness();
    const id = await addedId(
      await service.add(OWNER, {
        provider: "deepseek",
        apiKey: fakeApiKey("deepseek", "ok"),
      }),
    );
    repos.modelSlots.set({
      chat: { credentialId: id, modelId: "deepseek-v4-pro" },
      check: { credentialId: id, modelId: "deepseek-flash" },
    });
    const before = providers.requests.length;
    await service.rotate(OWNER, id, { apiKey: fakeApiKey("deepseek", "ok", "2222") });
    expect(
      providers.requests
        .slice(before)
        .filter((request) => request.method === "POST")
        .map((request) => request.body?.["model"]),
    ).toEqual(["deepseek-v4-pro", "deepseek-flash"]);
  });

  it("用目录默认模型验活并填两个槽；同一家再加 → credential_exists，不发请求", async () => {
    const { service, providers, repos } = await harness();
    const id = await addedId(
      await service.add(OWNER, { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok") }),
    );
    const choice = { credentialId: id, modelId: "deepseek-v4-pro" };
    expect(repos.modelSlots.get()).toEqual({ chat: choice, check: choice });
    expect(repos.modelAccess.mode()).toBe("byok");

    const before = providers.requests.length;
    expect(
      await service.add(OWNER, { provider: "deepseek", apiKey: fakeApiKey("deepseek", "invalid") }),
    ).toEqual({ ok: false, error: "credential_exists" });
    expect(providers.requests).toHaveLength(before);
  });
});

describe("list（GET /credentials）", () => {
  it("OpenRouter 顺带查 /key 余额；DeepSeek 查 /user/balance；都不存", async () => {
    const openrouter = await harness();
    await openrouter.service.add(OWNER, {
      provider: "openrouter",
      apiKey: fakeApiKey("openrouter", "ok"),
    });
    expect((await openrouter.service.list(OWNER, { withBalance: true }))[0]?.balance).toEqual({
      kind: "amounts",
      amounts: [{ currency: "USD", amount: "7.5" }],
    });
    expect(openrouter.providers.requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/api/v1/key",
    });

    const deepseek = await harness();
    await deepseek.service.add(OWNER, {
      provider: "deepseek",
      apiKey: fakeApiKey("deepseek", "ok"),
    });
    expect((await deepseek.service.list(OWNER, { withBalance: true }))[0]?.balance).toEqual({
      kind: "amounts",
      amounts: [{ currency: "USD", amount: "12.34" }],
    });
  });

  it("Kimi 按凭证存的区域查余额：中国区打 .cn 记人民币，国际区打 .ai 记美元", async () => {
    const cn = await harness();
    await cn.service.add(OWNER, { provider: "kimi", apiKey: fakeApiKey("kimi", "cnonly") });
    expect((await cn.service.list(OWNER, { withBalance: true }))[0]?.balance).toEqual({
      kind: "amounts",
      amounts: [{ currency: "CNY", amount: "49.58" }],
    });
    expect(cn.providers.requests.at(-1)).toMatchObject({
      host: "api.moonshot.cn",
      method: "GET",
      path: "/v1/users/me/balance",
    });

    const intl = await harness();
    await intl.service.add(OWNER, { provider: "kimi", apiKey: fakeApiKey("kimi", "ok") });
    expect((await intl.service.list(OWNER, { withBalance: true }))[0]?.balance).toEqual({
      kind: "amounts",
      amounts: [{ currency: "USD", amount: "49.58" }],
    });
    expect(intl.providers.requests.at(-1)).toMatchObject({ host: "api.moonshot.ai" });
  });

  it("余额接口失败不阻塞列表：Kimi 查余额 401 → balance null，凭证照常返回", async () => {
    const h = await harness();
    await h.service.add(OWNER, { provider: "kimi", apiKey: fakeApiKey("kimi", "ok") });
    h.failOutbound(401);
    const [view] = await h.service.list(OWNER, { withBalance: true });
    expect(view).toMatchObject({ provider: "kimi", balance: null });
  });

  it("没有凭证 → 空；不要余额时不解密、不出站", async () => {
    const { service, providers } = await harness();
    expect(await service.list(OWNER, { withBalance: true })).toEqual([]);
    await service.add(OWNER, {
      provider: "deepseek",
      apiKey: fakeApiKey("deepseek", "ok"),
    });
    const before = providers.requests.length;
    expect((await service.list(OWNER, { withBalance: false }))[0]?.balance).toBeNull();
    expect(providers.requests).toHaveLength(before);
  });
});

describe("凭证状态", () => {
  async function saved() {
    const h = await harness();
    const id = await addedId(
      await h.service.add(OWNER, {
        provider: "anthropic",
        apiKey: fakeApiKey("anthropic", "ok"),
      }),
    );
    h.repos.modelSlots.set({
      chat: { credentialId: id, modelId: "claude-sonnet-5-5" },
      check: { credentialId: id, modelId: "claude-haiku-5-5" },
    });
    const credential = { id, provider: "anthropic" } as const;
    return { ...h, id, credential };
  }

  it("resolveModel：对话槽 / 巡检槽各取各的模型；没有凭证 → null", async () => {
    const empty = await harness();
    expect(await empty.service.resolveModel(OWNER, "chat")).toBeNull();

    const { service } = await saved();
    expect(await service.resolveModel(OWNER, "chat")).toMatchObject({
      provider: "anthropic",
      modelId: "claude-sonnet-5-5",
      status: "ok",
    });
    expect((await service.resolveModel(OWNER, "check"))?.modelId).toBe("claude-haiku-5-5");
  });

  it("运行时 invalid_key 写状态 + status_changed_at；之后一次成功调用拉回 ok", async () => {
    const { service, repos, advance, id, failOutbound, restoreOutbound } = await saved();
    const resolved = await service.resolveModel(OWNER, "chat");

    // key 在 provider 侧被吊销
    advance(60_000);
    failOutbound(401);
    await expect(
      generateText({ model: resolved!.languageModel, prompt: "hi", maxRetries: 0 }),
    ).rejects.toThrow();
    expect(repos.modelCredential.get(id)).toMatchObject({
      status: "invalid_key",
      statusChangedAt: "2026-10-24T08:01:00.000Z",
    });

    advance(60_000);
    restoreOutbound();
    await generateText({ model: resolved!.languageModel, prompt: "hi", maxRetries: 0 });
    expect(repos.modelCredential.get(id)).toMatchObject({
      status: "ok",
      statusChangedAt: "2026-10-24T08:02:00.000Z",
    });
  });

  it("verify（重新检查）：失效类错误写状态，通过回 ok；没有凭证 → null", async () => {
    const empty = await harness();
    expect(await empty.service.verify(OWNER, "missing")).toBeNull();

    const { service, repos, id, failOutbound, restoreOutbound } = await saved();
    failOutbound(401);
    expect(await service.verify(OWNER, id)).toEqual({ ok: false, error: "invalid_key" });
    expect(repos.modelCredential.get(id)?.status).toBe("invalid_key");
    restoreOutbound();
    expect(await service.verify(OWNER, id)).toMatchObject({
      ok: true,
      credential: { status: "ok" },
    });
  });

  it("recordModelError：rate_limited 不改凭证状态，out_of_credit 改", async () => {
    const { service, repos, id, credential } = await saved();
    const { APICallError } = await import("ai");
    const call = (status: number, body: unknown) =>
      new APICallError({
        message: "x",
        url: "https://api.anthropic.com/v1/messages",
        requestBodyValues: {},
        statusCode: status,
        responseBody: JSON.stringify(body),
      });
    expect(
      service.recordModelError(credential, call(429, { error: { type: "rate_limit_error" } })),
    ).toBe("rate_limited");
    expect(repos.modelCredential.get(id)?.status).toBe("ok");
    expect(
      service.recordModelError(
        credential,
        call(400, {
          error: {
            type: "invalid_request_error",
            message: "You have reached your specified API usage limits.",
          },
        }),
      ),
    ).toBe("out_of_credit");
    expect(repos.modelCredential.get(id)?.status).toBe("out_of_credit");
  });

  it("onStatusChanged：只在状态真的切换时回调（同值重写不回调），系统通知据此只投一次", async () => {
    const { service, statusChanges, id, credential } = await saved();
    const { APICallError } = await import("ai");
    const invalid = new APICallError({
      message: "x",
      url: "https://api.anthropic.com/v1/messages",
      requestBodyValues: {},
      statusCode: 401,
      responseBody: JSON.stringify({ error: { type: "authentication_error" } }),
    });
    service.recordModelError(credential, invalid);
    service.recordModelError(credential, invalid);
    expect(statusChanges).toEqual(["invalid_key"]);
    await service.verify(OWNER, id);
    expect(statusChanges).toEqual(["invalid_key", "ok"]);
  });

  it("setSlots：用已存 key 验活新选择；白名单外拒；通过才写", async () => {
    const { service, providers, repos, id } = await saved();
    const opus = { credentialId: id, modelId: "claude-opus-5-5" };
    expect(
      await service.setSlots(OWNER, {
        chat: { credentialId: id, modelId: "gpt-6-luna" },
        check: opus,
      }),
    ).toEqual({ ok: false, error: "model_not_allowed" });
    const before = providers.requests.length;
    expect(await service.setSlots(OWNER, { chat: opus, check: opus })).toEqual({
      ok: true,
      slots: { chat: opus, check: opus },
    });
    // 两槽同一选择只验一次
    expect(providers.requests.slice(before).map((request) => request.body?.["model"])).toEqual([
      "claude-opus-5-5",
    ]);
    expect(repos.modelSlots.get()?.chat).toEqual(opus);
  });

  it("setSlots 验活失败：原选择不变，失效结论写回被验的那份凭证，另一份不受影响", async () => {
    const { service, repos, id, failOutbound } = await saved();
    const other = await addedId(
      await service.add(OWNER, { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok") }),
    );
    const before = repos.modelSlots.get();
    failOutbound(401);
    const flash = { credentialId: other, modelId: "deepseek-flash" };
    expect(await service.setSlots(OWNER, { chat: flash, check: flash })).toEqual({
      ok: false,
      error: "invalid_key",
    });
    expect(repos.modelSlots.get()).toEqual(before);
    expect(repos.modelCredential.get(other)?.status).toBe("invalid_key");
    expect(repos.modelCredential.get(id)?.status).toBe("ok");
  });

  it("setSlots 只验新选择：另一个槽的 key 已失效时，改这个槽照样成功、不重验那把 key", async () => {
    const { service, repos, id } = await saved();
    const other = await addedId(
      await service.add(OWNER, { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok") }),
    );
    const sonnet = { credentialId: id, modelId: "claude-sonnet-5-5" };
    const flash = { credentialId: other, modelId: "deepseek-flash" };
    await service.setSlots(OWNER, { chat: sonnet, check: sonnet });
    repos.modelCredential.setStatus(id, "invalid_key");
    expect(await service.setSlots(OWNER, { chat: flash, check: sonnet })).toEqual({
      ok: true,
      slots: { chat: flash, check: sonnet },
    });
    // 没重验：失效状态不被这次切换改写
    expect(repos.modelCredential.get(id)?.status).toBe("invalid_key");
  });

  it("resolveModel：两槽跨凭证时各用各的 provider", async () => {
    const { service, id } = await saved();
    const other = await addedId(
      await service.add(OWNER, { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok") }),
    );
    await service.setSlots(OWNER, {
      chat: { credentialId: id, modelId: "claude-sonnet-5-5" },
      check: { credentialId: other, modelId: "deepseek-flash" },
    });
    expect(await service.resolveModel(OWNER, "check")).toMatchObject({
      credentialId: other,
      provider: "deepseek",
      modelId: "deepseek-flash",
    });
    expect((await service.resolveModel(OWNER, "chat"))?.provider).toBe("anthropic");
  });

  it("remove：删最后一份清槽、切 hosted，密文信封消失，之后 resolveModel → null", async () => {
    const { service, repos, id } = await saved();
    expect(repos.modelAccess.mode()).toBe("byok");
    expect(await service.remove(OWNER, id, {})).toEqual({ ok: true });
    expect(repos.modelCredential.getSealedKey(id)).toBeNull();
    expect(repos.modelSlots.get()).toBeNull();
    expect(repos.modelAccess.mode()).toBe("hosted");
    expect(await service.resolveModel(OWNER, "chat")).toBeNull();
    expect(await service.remove(OWNER, id, {})).toBeNull();
  });

  it("remove：还有别的凭证时，被槽引用的那份要替代，没被引用的可删且槽不变", async () => {
    const { service, repos, id } = await saved();
    const other = await addedId(
      await service.add(OWNER, { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok") }),
    );
    const slots = repos.modelSlots.get();
    expect(await service.remove(OWNER, id, {})).toEqual({ ok: false, error: "credential_in_use" });
    expect(await service.remove(OWNER, other, {})).toEqual({ ok: true });
    expect(repos.modelSlots.get()).toEqual(slots);
    expect(repos.modelAccess.mode()).toBe("byok");
  });
});

describe("KEK 轮换", () => {
  it("previous 在钥匙圈里时照常解密，并惰性把 DEK 重包到 current", async () => {
    const v1 = await parseKek(kekSecret(1, 7));
    const { service, repos, rotate } = await harness({ current: v1 });
    const id = await addedId(
      await service.add(OWNER, {
        provider: "anthropic",
        apiKey: fakeApiKey("anthropic", "ok"),
      }),
    );
    const v2 = await parseKek(kekSecret(2, 9));
    rotate({ current: v2, previous: v1 });
    expect(await service.resolveModel(OWNER, "chat")).not.toBeNull();
    expect(repos.modelCredential.getSealedKey(id)?.kekVersion).toBe(2);

    rotate({ current: v2 });
    expect(await service.resolveModel(OWNER, "chat")).not.toBeNull();
  });
});

function addedId(result: CredentialWriteResult): string {
  if (!result.ok) throw new Error(`add failed: ${result.error}`);
  return result.credential.id;
}

describe("区域自动判断（ADR-0241 §6）", () => {
  // 只数验活 / 模型调用；写入与 verify 返回的视图会顺带 GET 余额，不算探测
  const probedHosts = (providers: { requests: readonly { host: string; method: string }[] }) =>
    providers.requests.filter((request) => request.method !== "GET").map((request) => request.host);

  it("中国区 key：先试国际区，401 再试中国区；之后的模型调用都发中国区", async () => {
    const { service, providers, repos } = await harness();
    const added = await service.add(OWNER, {
      provider: "kimi",
      apiKey: fakeApiKey("kimi", "cnonly"),
    });
    expect(added).toMatchObject({ ok: true, credential: { region: "cn" } });
    expect(probedHosts(providers)).toEqual(["api.moonshot.ai", "api.moonshot.cn"]);
    expect(repos.modelCredential.getByProvider("kimi")?.region).toBe("cn");

    const before = probedHosts(providers).length;
    const resolved = await service.resolveModel(OWNER, "chat");
    await generateText({ model: resolved!.languageModel, prompt: "hi", maxRetries: 0 });
    expect(probedHosts(providers).slice(before)).toEqual(["api.moonshot.cn"]);
  });

  it("国际区通过就不再试中国区", async () => {
    const { service, providers } = await harness();
    await service.add(OWNER, { provider: "glm", apiKey: fakeApiKey("glm", "ok") });
    expect(probedHosts(providers)).toEqual(["api.z.ai"]);
  });

  it("GLM 记下通过的区域用于出站，但不向外显示", async () => {
    const { service, providers, repos } = await harness();
    const added = await service.add(OWNER, {
      provider: "glm",
      apiKey: fakeApiKey("glm", "cnonly"),
    });
    expect(added).toMatchObject({ ok: true, credential: { region: null } });
    expect(repos.modelCredential.getByProvider("glm")?.region).toBe("cn");
    expect(probedHosts(providers)).toEqual(["api.z.ai", "open.bigmodel.cn"]);
  });

  it("两区都 401：invalid_key，不落库", async () => {
    const { service, providers, repos } = await harness();
    const added = await service.add(OWNER, {
      provider: "kimi",
      apiKey: fakeApiKey("kimi", "invalid"),
    });
    expect(added).toEqual({ ok: false, error: "invalid_key" });
    expect(probedHosts(providers)).toEqual(["api.moonshot.ai", "api.moonshot.cn"]);
    expect(repos.modelCredential.list()).toEqual([]);
  });

  it("非 401 的失败不换区：余额不足直接返回，不落库", async () => {
    const { service, providers, repos } = await harness();
    const added = await service.add(OWNER, {
      provider: "kimi",
      apiKey: fakeApiKey("kimi", "credit"),
    });
    expect(added).toEqual({ ok: false, error: "out_of_credit" });
    expect(probedHosts(providers)).toEqual(["api.moonshot.ai"]);
    expect(repos.modelCredential.list()).toEqual([]);
  });

  it("换 key 重新判断区域：新 key 属于另一个区时区域跟着换；旧 key 的区域在失败时不动", async () => {
    const { service, repos } = await harness();
    const added = await service.add(OWNER, { provider: "kimi", apiKey: fakeApiKey("kimi", "ok") });
    if (!added.ok) throw new Error("add failed");
    const id = added.credential.id;
    expect((await service.rotate(OWNER, id, { apiKey: fakeApiKey("kimi", "invalid") }))?.ok).toBe(
      false,
    );
    expect(repos.modelCredential.get(id)?.region).toBe("intl");
    await service.rotate(OWNER, id, { apiKey: fakeApiKey("kimi", "cnonly") });
    expect(repos.modelCredential.get(id)?.region).toBe("cn");
  });

  it("重新检查只用已记下的区域，不重新探测", async () => {
    const { service, providers } = await harness();
    const added = await service.add(OWNER, {
      provider: "kimi",
      apiKey: fakeApiKey("kimi", "cnonly"),
    });
    if (!added.ok) throw new Error("add failed");
    const before = probedHosts(providers).length;
    await service.verify(OWNER, added.credential.id);
    expect(probedHosts(providers).slice(before)).toEqual(["api.moonshot.cn"]);
  });

  it("不分区的服务商只试一个地址，区域记 null", async () => {
    const { service, providers, repos } = await harness();
    await service.add(OWNER, { provider: "deepseek", apiKey: fakeApiKey("deepseek", "invalid") });
    expect(probedHosts(providers)).toEqual(["api.deepseek.com"]);
    await service.add(OWNER, { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok") });
    expect(repos.modelCredential.getByProvider("deepseek")?.region).toBeNull();
  });
});
