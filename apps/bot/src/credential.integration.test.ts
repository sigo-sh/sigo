import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeApiKey } from "@sigla/model-access/testing";

import { disconnectCredentials, enableProviderForTest } from "../tests/testing/credentialKit";
import { createOwnerStores } from "./owner/ownerStores";

const ORIGIN = "https://bot.testnet.sigla.pro";
const ALICE = { token: "a".repeat(43), userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
const BOB = { token: "b".repeat(43), userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
const LOCAL_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(42)))}`;

function call(path: string, init: { method?: string; token?: string; body?: unknown } = {}) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

/** DELETE 不带请求体（SIG-228）：替代走查询串 `replacementCredentialId` + `replacementModelId`。 */
function removePath(id: string, replacement?: { credentialId: string; modelId: string }) {
  if (replacement === undefined) return `/credentials/${id}`;
  const query = new URLSearchParams({
    replacementCredentialId: replacement.credentialId,
    replacementModelId: replacement.modelId,
  });
  return `/credentials/${id}?${query}`;
}

async function configure(paused = false) {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused }));
}

/** miniflare 本地 Secrets Store 的 admin 面：测试里写入 dev KEK（生产由大佬在 Secrets Store 建）。 */
interface SecretsAdmin {
  create(value: string): Promise<string>;
}

beforeAll(async () => {
  const binding = env.CREDENTIAL_KEK as unknown as Record<string, () => Promise<SecretsAdmin>>;
  const admin = await binding["SecretsStoreSecret::admin_api"]!();
  await admin.create(LOCAL_KEK);
});

beforeEach(async () => {
  await configure();
});

let restoreProviders: (() => void)[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await configure();
  for (const restore of restoreProviders) restore();
  restoreProviders = [];
  await disconnectCredentials(call, ALICE.token);
  await env.BOT_CONFIG.delete("paused");
});

interface CredentialBody {
  readonly credential: { readonly id: string } & Record<string, unknown>;
}

async function addDeepseek(apiKey = fakeApiKey("deepseek", "ok", "d33p")) {
  const response = await call("/credentials", {
    method: "POST",
    token: ALICE.token,
    body: { provider: "deepseek", apiKey },
  });
  expect(response.status).toBe(201);
  return (await response.json<CredentialBody>()).credential;
}

async function addOpenAi() {
  restoreProviders.push(enableProviderForTest("openai"));
  const response = await call("/credentials", {
    method: "POST",
    token: ALICE.token,
    body: { provider: "openai", apiKey: fakeApiKey("openai", "ok", "0pen") },
  });
  expect(response.status).toBe(201);
  return (await response.json<CredentialBody>()).credential;
}

async function listCredentials(token = ALICE.token) {
  return (
    await (
      await call("/credentials", { token })
    ).json<{
      credentials: ({ readonly id: string } & Record<string, unknown>)[];
    }>()
  ).credentials;
}

async function slots(token = ALICE.token) {
  return (await (await call("/model-slots", { token })).json<{ slots: unknown }>()).slots;
}

async function me() {
  return (
    await (
      await call("/me", { token: ALICE.token })
    ).json<{
      owner: { keyFailures: unknown[] | null; modelAccess: string };
    }>()
  ).owner;
}

describe("区域自动判断（ADR-0241 §6）", () => {
  function connect(provider: "kimi" | "glm", apiKey: string) {
    restoreProviders.push(enableProviderForTest(provider));
    return call("/credentials", {
      method: "POST",
      token: ALICE.token,
      body: { provider, apiKey },
    });
  }

  it("国际区 401 转中国区：201，Kimi 显示识别出的区域，只有 cn 可回读", async () => {
    const response = await connect("kimi", fakeApiKey("kimi", "cnonly", "c0n1"));
    expect(response.status).toBe(201);
    expect((await response.json<CredentialBody>()).credential).toMatchObject({
      provider: "kimi",
      region: "cn",
    });
    expect((await listCredentials())[0]).toMatchObject({ provider: "kimi", region: "cn" });
    expect(await slots()).toMatchObject({ chat: { modelId: "kimi-k3.1-pro" } });
  });

  it("国际区直接通过：Kimi 记 intl，响应不带协议和 Base URL", async () => {
    const response = await connect("kimi", fakeApiKey("kimi", "ok", "1ntl"));
    expect(response.status).toBe(201);
    const { credential } = await response.json<CredentialBody>();
    expect(credential["region"]).toBe("intl");
    expect(JSON.stringify(credential)).not.toMatch(/moonshot|protocol|baseUrl/i);
  });

  it("GLM 不显示区域：只在中国区通过也回 null，模型调用仍发中国区由 service 测试守", async () => {
    const response = await connect("glm", fakeApiKey("glm", "cnonly", "g1m0"));
    expect(response.status).toBe(201);
    expect((await response.json<CredentialBody>()).credential["region"]).toBeNull();
  });

  it("两区都 401：422 INVALID_KEY，不落库，模型接入不变", async () => {
    const response = await connect("kimi", fakeApiKey("kimi", "invalid"));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "INVALID_KEY" });
    expect(await listCredentials()).toEqual([]);
    expect((await me()).modelAccess).toBe("hosted");
  });

  it("GLM 编程套餐错误码：422 CODING_PLAN_KEY，不落库", async () => {
    const response = await connect("glm", fakeApiKey("glm", "codingplan"));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "CODING_PLAN_KEY" });
    expect(await listCredentials()).toEqual([]);
  });

  it("Kimi 组织开了 IP 白名单：422 IP_RESTRICTED，不落库", async () => {
    const response = await connect("kimi", fakeApiKey("kimi", "iplocked"));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "IP_RESTRICTED" });
    expect(await listCredentials()).toEqual([]);
  });

  it("未开放的服务商：产品开关不动，GLM 保存被拒", async () => {
    const response = await call("/credentials", {
      method: "POST",
      token: ALICE.token,
      body: { provider: "glm", apiKey: fakeApiKey("glm", "ok") },
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "MODEL_NOT_ALLOWED" });
  });
});

describe("POST /credentials", () => {
  it("验活通过 → 201，只回 id / provider / 末 4 位 / 状态 / 时间 / 余额；/me 看到 keyFailures 为空", async () => {
    const response = await call("/credentials", {
      method: "POST",
      token: ALICE.token,
      body: {
        provider: "deepseek",
        apiKey: fakeApiKey("deepseek", "ok", "7k2q"),
      },
    });
    expect(response.status).toBe(201);
    const body = await response.json<CredentialBody>();
    expect(body.credential).toMatchObject({
      provider: "deepseek",
      keyLast4: "7k2q",
      status: "ok",
      balance: { kind: "amounts" },
    });
    expect(Object.keys(body.credential).sort()).toEqual(
      [
        "balance",
        "createdAt",
        "endpoint",
        "id",
        "keyLast4",
        "provider",
        "region",
        "status",
        "statusChangedAt",
        "updatedAt",
      ].sort(),
    );

    expect(await (await call("/me", { token: ALICE.token })).json()).toEqual({
      status: "ok",
      owner: { status: "active", purgeAt: null, keyFailures: [], modelAccess: "byok" },
    });
    // 本文件首例吃下 isolate 冷启 + provider SDK 加载（单跑约 5 s），全量并行时会顶到 15 s 缺省上限
  }, 30_000);

  it("第一份凭证切到 byok，两个槽都填目录默认模型", async () => {
    const credential = await addDeepseek();
    const chosen = { credentialId: credential.id, modelId: "deepseek-v4-pro" };
    expect(await slots()).toEqual({ chat: chosen, check: chosen });
    expect((await me()).modelAccess).toBe("byok");
  });

  it("之后再加凭证不改开关和槽：切回 hosted 后加第二份仍是 hosted，槽仍指第一份", async () => {
    const first = await addDeepseek();
    const before = await slots();
    const toHosted = await call("/model-access", {
      method: "PUT",
      token: ALICE.token,
      body: { mode: "hosted" },
    });
    expect(toHosted.status).toBe(200);

    const second = await addOpenAi();
    expect(second.id).not.toBe(first.id);
    expect(await slots()).toEqual(before);
    expect((await me()).modelAccess).toBe("hosted");
    expect((await listCredentials()).map((item) => item["provider"])).toEqual([
      "deepseek",
      "openai",
    ]);
  });

  it("每个预设服务商至多一份：再加同一家 → 409 CREDENTIAL_EXISTS，不发验活、不动已有凭证", async () => {
    const first = await addDeepseek();
    const response = await call("/credentials", {
      method: "POST",
      token: ALICE.token,
      body: { provider: "deepseek", apiKey: fakeApiKey("deepseek", "invalid", "n3w1") },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "CREDENTIAL_EXISTS" });
    expect(await listCredentials()).toMatchObject([{ id: first.id, keyLast4: "d33p" }]);
  });

  it.each([
    ["deepseek", "invalid", 422, "INVALID_KEY"],
    ["deepseek", "credit", 422, "OUT_OF_CREDIT"],
    ["deepseek", "ratelimit", 503, "RATE_LIMITED"],
    ["openrouter", "invalid", 422, "INVALID_KEY"],
    ["kimi", "invalid", 422, "INVALID_KEY"],
    // 未开放的 provider（SIGLA-1666 / SIGLA-1670）：key 再好也不发请求
    ["glm", "ok", 422, "MODEL_NOT_ALLOWED"],
  ] as const)("%s %s → %i %s，不保存", async (provider, scenario, status, error) => {
    const response = await call("/credentials", {
      method: "POST",
      token: ALICE.token,
      body: { provider, apiKey: fakeApiKey(provider, scenario) },
    });
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error });
    expect(await listCredentials()).toEqual([]);
    expect(await slots()).toBeNull();
  });

  it("坏请求体（含不再接受的模型字段）→ 400", async () => {
    for (const body of [
      { provider: "gemini", apiKey: "sk-xxxxxxxxxxxx" },
      { provider: "openai", apiKey: "short" },
      { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok"), chatModel: "deepseek-flash" },
      { provider: "deepseek", apiKey: fakeApiKey("deepseek", "ok"), checkModel: null },
    ]) {
      const response = await call("/credentials", { method: "POST", token: ALICE.token, body });
      expect(response.status).toBe(400);
    }
  });

  it("🔒 明文 key 不进日志：整轮存 / 读 / 改 / 验 / 失败后，捕获的 console 里 grep 不到 key 前缀", async () => {
    const lines: string[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(" "));
      });
    }
    const good = fakeApiKey("deepseek", "ok");
    const { id } = await addDeepseek(good);
    await call("/credentials", { token: ALICE.token });
    const flash = { credentialId: id, modelId: "deepseek-flash" };
    await call("/model-slots", {
      method: "PUT",
      token: ALICE.token,
      body: { chat: flash, check: flash },
    });
    await call(`/credentials/${id}/verify`, { method: "POST", token: ALICE.token });
    await call(`/credentials/${id}`, {
      method: "PUT",
      token: ALICE.token,
      body: { apiKey: fakeApiKey("deepseek", "down") },
    });
    const log = lines.join("\n");
    expect(log).not.toMatch(/sk-/);
    expect(log).not.toContain(good);
  });
});

describe("GET / PUT / verify / DELETE /credentials/:id", () => {
  it("GET 回 DeepSeek 余额；每个所有者各读各的；key 不下发", async () => {
    const apiKey = fakeApiKey("deepseek", "ok", "d33p");
    await addDeepseek(apiKey);
    const response = await call("/credentials", { token: ALICE.token });
    const text = await response.text();
    expect(text).not.toContain(apiKey);
    expect(JSON.parse(text)).toMatchObject({
      credentials: [
        {
          provider: "deepseek",
          keyLast4: "d33p",
          balance: { kind: "amounts", amounts: [{ currency: "USD", amount: "12.34" }] },
        },
      ],
    });
    expect(await listCredentials(BOB.token)).toEqual([]);
  });

  it("PUT 换 key：验活过才换、状态回 ok、槽不动；验活不过旧 key 不变", async () => {
    const { id } = await addDeepseek();
    const before = await slots();

    const rejected = await call(`/credentials/${id}`, {
      method: "PUT",
      token: ALICE.token,
      body: { apiKey: fakeApiKey("deepseek", "invalid", "bad1") },
    });
    expect(rejected.status).toBe(422);
    expect(await rejected.json()).toEqual({ error: "INVALID_KEY" });
    expect(await listCredentials()).toMatchObject([{ id, keyLast4: "d33p", status: "ok" }]);

    const rotated = await call(`/credentials/${id}`, {
      method: "PUT",
      token: ALICE.token,
      body: { apiKey: fakeApiKey("deepseek", "ok", "n3w2") },
    });
    expect(rotated.status).toBe(200);
    expect(await rotated.json()).toMatchObject({ credential: { id, keyLast4: "n3w2" } });
    expect(await slots()).toEqual(before);
    expect((await me()).modelAccess).toBe("byok");
  });

  it("新 key 无权用当前模型：不带替代 → 422 MODEL_UNAVAILABLE，旧 key 和槽都不变", async () => {
    const { id } = await addDeepseek();
    const before = await slots();
    const response = await call(`/credentials/${id}`, {
      method: "PUT",
      token: ALICE.token,
      body: { apiKey: fakeApiKey("deepseek", "limited", "l1m1") },
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "MODEL_UNAVAILABLE" });
    expect(await listCredentials()).toMatchObject([{ id, keyLast4: "d33p" }]);
    expect(await slots()).toEqual(before);
  });

  it("换 key 死锁：旧 key 已失效，带替代模型验活通过后一并换 key 和换槽，状态回 ok", async () => {
    const { id } = await addDeepseek();
    await runInDurableObject(env.BOT_OWNER.getByName(ALICE.userId), (_, state) => {
      createOwnerStores(state.storage).modelCredential.setStatus(id, "invalid_key");
    });
    const response = await call(`/credentials/${id}`, {
      method: "PUT",
      token: ALICE.token,
      body: {
        apiKey: fakeApiKey("deepseek", "limited", "l1m1"),
        replacementModelId: "deepseek-flash",
      },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      credential: { id, keyLast4: "l1m1", status: "ok" },
    });
    const flash = { credentialId: id, modelId: "deepseek-flash" };
    expect(await slots()).toEqual({ chat: flash, check: flash });
  });

  it("换 key 的替代模型验活不过 / 不在白名单：key 和槽都不变", async () => {
    const { id } = await addDeepseek();
    const before = await slots();
    for (const [apiKey, replacementModelId, status, error] of [
      [fakeApiKey("deepseek", "invalid", "bad1"), "deepseek-flash", 422, "INVALID_KEY"],
      [fakeApiKey("deepseek", "ok", "n3w2"), "gpt-6-luna", 422, "MODEL_NOT_ALLOWED"],
    ] as const) {
      const response = await call(`/credentials/${id}`, {
        method: "PUT",
        token: ALICE.token,
        body: { apiKey, replacementModelId },
      });
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ error });
    }
    expect(await listCredentials()).toMatchObject([{ id, keyLast4: "d33p" }]);
    expect(await slots()).toEqual(before);
  });

  it("换 key 带替代模型只换引用这份凭证的槽", async () => {
    const deepseek = await addDeepseek();
    const openai = await addOpenAi();
    const stays = { credentialId: openai.id, modelId: "gpt-6-luna" };
    await call("/model-slots", {
      method: "PUT",
      token: ALICE.token,
      body: { chat: { credentialId: deepseek.id, modelId: "deepseek-v4-pro" }, check: stays },
    });
    const response = await call(`/credentials/${deepseek.id}`, {
      method: "PUT",
      token: ALICE.token,
      body: { apiKey: fakeApiKey("deepseek", "ok", "n3w2"), replacementModelId: "deepseek-flash" },
    });
    expect(response.status).toBe(200);
    expect(await slots()).toEqual({
      chat: { credentialId: deepseek.id, modelId: "deepseek-flash" },
      check: stays,
    });
    // 还原成只引用 DeepSeek，收尾才删得掉
    const back = { credentialId: deepseek.id, modelId: "deepseek-flash" };
    await call("/model-slots", {
      method: "PUT",
      token: ALICE.token,
      body: { chat: back, check: back },
    });
  });

  it("verify 通过回 ok；没有这份凭证时 PUT / verify / DELETE → 404 NO_CREDENTIAL", async () => {
    const { id } = await addDeepseek();
    const verified = await call(`/credentials/${id}/verify`, {
      method: "POST",
      token: ALICE.token,
    });
    expect(await verified.json()).toMatchObject({ credential: { id, status: "ok" } });

    for (const [path, method, body] of [
      ["/credentials/missing/verify", "POST", undefined],
      ["/credentials/missing", "PUT", { apiKey: fakeApiKey("deepseek", "ok") }],
      ["/credentials/missing", "DELETE", undefined],
    ] as const) {
      const missing = await call(path, { method, token: ALICE.token, body });
      expect(missing.status).toBe(404);
      expect(await missing.json()).toEqual({ error: "NO_CREDENTIAL" });
    }
  });

  it("每份凭证独立加密：两份的 DEK 与密文都不同；删一份只销毁它的信封，另一份还解得开", async () => {
    const first = await addDeepseek();
    const second = await addOpenAi();
    const stub = env.BOT_OWNER.getByName(ALICE.userId);
    const sealed = () =>
      runInDurableObject(stub, (_instance, state) =>
        state.storage.sql
          .exec<{ id: string; dek: string; key: string }>(
            "SELECT id, hex(dek_wrapped) AS dek, hex(key_ciphertext) AS key FROM model_credentials ORDER BY rowid",
          )
          .toArray(),
      );
    const [a, b] = await sealed();
    expect([a?.id, b?.id]).toEqual([first.id, second.id]);
    expect(a?.dek).not.toBe(b?.dek);
    expect(a?.key).not.toBe(b?.key);

    expect(
      (await call(`/credentials/${second.id}`, { method: "DELETE", token: ALICE.token })).status,
    ).toBe(204);
    expect((await sealed()).map((row) => row.id)).toEqual([first.id]);
    const verified = await call(`/credentials/${first.id}/verify`, {
      method: "POST",
      token: ALICE.token,
    });
    expect(verified.status).toBe(200);
  });

  it("删未被引用的凭证：槽和开关不动", async () => {
    await addDeepseek();
    const second = await addOpenAi();
    const before = await slots();
    expect(
      (await call(`/credentials/${second.id}`, { method: "DELETE", token: ALICE.token })).status,
    ).toBe(204);
    expect(await slots()).toEqual(before);
    expect((await me()).modelAccess).toBe("byok");
  });

  it("删被槽引用的凭证不带替代 → 409 CREDENTIAL_IN_USE，什么都不变", async () => {
    const first = await addDeepseek();
    await addOpenAi();
    const before = await slots();
    const response = await call(`/credentials/${first.id}`, {
      method: "DELETE",
      token: ALICE.token,
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "CREDENTIAL_IN_USE" });
    expect(await slots()).toEqual(before);
    expect(await listCredentials()).toHaveLength(2);
  });

  it("删被槽引用的凭证带替代 → 204，替代填进引用它的槽，凭证消失，没有槽指向它", async () => {
    const first = await addDeepseek();
    const second = await addOpenAi();
    const replacement = { credentialId: second.id, modelId: "gpt-6-luna" };
    const response = await call(removePath(first.id, replacement), {
      method: "DELETE",
      token: ALICE.token,
    });
    expect(response.status).toBe(204);
    expect(await slots()).toEqual({ chat: replacement, check: replacement });
    expect((await listCredentials()).map((item) => item.id)).toEqual([second.id]);
    expect((await me()).modelAccess).toBe("byok");
  });

  it("只有一个槽引用时：替代只换那个槽，另一个槽不动", async () => {
    const deepseek = await addDeepseek();
    const openai = await addOpenAi();
    const stays = { credentialId: deepseek.id, modelId: "deepseek-flash" };
    await call("/model-slots", {
      method: "PUT",
      token: ALICE.token,
      body: { chat: { credentialId: openai.id, modelId: "gpt-6-luna" }, check: stays },
    });
    const replacement = { credentialId: deepseek.id, modelId: "deepseek-v4-pro" };
    const response = await call(removePath(openai.id, replacement), {
      method: "DELETE",
      token: ALICE.token,
    });
    expect(response.status).toBe(204);
    expect(await slots()).toEqual({ chat: replacement, check: stays });
  });

  it("替代不在白名单 / 指向自己或不存在的凭证：被拒，凭证和槽都不变", async () => {
    const first = await addDeepseek();
    const second = await addOpenAi();
    const before = await slots();
    for (const [replacement, status, error] of [
      [{ credentialId: second.id, modelId: "deepseek-flash" }, 422, "MODEL_NOT_ALLOWED"],
      [{ credentialId: first.id, modelId: "deepseek-flash" }, 409, "CREDENTIAL_IN_USE"],
      [{ credentialId: "missing", modelId: "gpt-6-luna" }, 404, "NO_CREDENTIAL"],
    ] as const) {
      const response = await call(removePath(first.id, replacement), {
        method: "DELETE",
        token: ALICE.token,
      });
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ error });
    }
    expect(await slots()).toEqual(before);
    expect(await listCredentials()).toHaveLength(2);
    expect(
      (
        await call(`/credentials/${first.id}?unexpected=true`, {
          method: "DELETE",
          token: ALICE.token,
        })
      ).status,
    ).toBe(400);
  });

  it("替代已被别处删掉、这份成了最后一把：404，不静默切回托管（用户没看过那条提示）", async () => {
    const { id } = await addDeepseek();
    const before = await slots();
    const response = await call(removePath(id, { credentialId: "gone", modelId: "gpt-6-luna" }), {
      method: "DELETE",
      token: ALICE.token,
    });
    expect(response.status).toBe(404);
    expect(await slots()).toEqual(before);
    expect((await me()).modelAccess).toBe("byok");
    expect(await listCredentials()).toHaveLength(1);
  });

  it("替代验活不过 → 422，失败原因回给界面，要删的凭证和槽都不变（改槽继续重新验活）", async () => {
    const first = await addDeepseek();
    const second = await addOpenAi();
    // 这把 key 无权用 OpenAI 的默认模型；换 key 时用便宜档验活存进去
    await call(`/credentials/${second.id}`, {
      method: "PUT",
      token: ALICE.token,
      body: { apiKey: fakeApiKey("openai", "limited", "l1m1"), replacementModelId: "gpt-6-luna" },
    });
    const before = await slots();
    const response = await call(
      removePath(first.id, { credentialId: second.id, modelId: "gpt-6.1-sol" }),
      {
        method: "DELETE",
        token: ALICE.token,
      },
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "MODEL_UNAVAILABLE" });
    expect(await slots()).toEqual(before);
    expect(await listCredentials()).toHaveLength(2);
  });

  it("DELETE 最后一份 → 204，槽清空，/me 回到未接模型（模型接入回 hosted）", async () => {
    const { id } = await addDeepseek();
    expect(
      (await call(`/credentials/${id}`, { method: "DELETE", token: ALICE.token })).status,
    ).toBe(204);
    expect(await slots()).toBeNull();
    expect(await (await call("/me", { token: ALICE.token })).json()).toEqual({
      status: "ok",
      owner: { status: "active", purgeAt: null, keyFailures: null, modelAccess: "hosted" },
    });
  });

  it("会话 / 暂停：401 / 503；方法不对 405", async () => {
    expect((await call("/credentials")).status).toBe(401);
    await configure(true);
    expect((await call("/credentials", { token: ALICE.token })).status).toBe(503);
    await configure();
    expect((await call("/credentials", { method: "PATCH", token: ALICE.token })).status).toBe(405);
    expect((await call("/model-slots", { method: "POST", token: ALICE.token })).status).toBe(405);
  });
});

describe("PUT /model-slots", () => {
  it("用已存 key 验活后改槽；槽可跨凭证", async () => {
    const deepseek = await addDeepseek();
    const openai = await addOpenAi();
    const next = {
      chat: { credentialId: openai.id, modelId: "gpt-6-luna" },
      check: { credentialId: deepseek.id, modelId: "deepseek-flash" },
    };
    const response = await call("/model-slots", {
      method: "PUT",
      token: ALICE.token,
      body: next,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ slots: next });
    expect(await slots()).toEqual(next);

    // 还原成只引用 DeepSeek，收尾才删得掉（两份都被引用时删不了）
    const back = { credentialId: deepseek.id, modelId: "deepseek-flash" };
    await call("/model-slots", {
      method: "PUT",
      token: ALICE.token,
      body: { chat: back, check: back },
    });
  });

  it("跨凭证改槽验活不过：422，失败原因回给界面，原选择不变", async () => {
    const deepseek = await addDeepseek();
    const openai = await addOpenAi();
    await call(`/credentials/${openai.id}`, {
      method: "PUT",
      token: ALICE.token,
      body: { apiKey: fakeApiKey("openai", "limited", "l1m1"), replacementModelId: "gpt-6-luna" },
    });
    const before = await slots();
    const response = await call("/model-slots", {
      method: "PUT",
      token: ALICE.token,
      body: {
        chat: { credentialId: openai.id, modelId: "gpt-6.1-sol" },
        check: { credentialId: deepseek.id, modelId: "deepseek-flash" },
      },
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "MODEL_UNAVAILABLE" });
    expect(await slots()).toEqual(before);
  });

  it("白名单外 / 引用不存在的凭证 / 坏请求体被拒，原选择不变", async () => {
    const { id } = await addDeepseek();
    const before = await slots();
    const flash = { credentialId: id, modelId: "deepseek-flash" };
    for (const [body, status, error] of [
      [
        { chat: { credentialId: id, modelId: "gpt-6-luna" }, check: flash },
        422,
        "MODEL_NOT_ALLOWED",
      ],
      [{ chat: { credentialId: "missing", modelId: "x" }, check: flash }, 404, "NO_CREDENTIAL"],
      [{ chat: flash }, 400, "VALIDATION_ERROR"],
    ] as const) {
      const response = await call("/model-slots", { method: "PUT", token: ALICE.token, body });
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ error });
    }
    expect(await slots()).toEqual(before);
  });
});
