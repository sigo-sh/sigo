import { afterEach, describe, expect, it, vi } from "vitest";

import { BotCredentialError, createBotCredentialApi } from "./botCredentialApi";

// 线上形状按 `@sigla/bot/contract` 的凭证视图（SIG-228）：字段齐全才解得过
const CREDENTIAL = {
  id: "cred-1",
  provider: "openrouter",
  endpoint: null,
  region: null,
  keyLast4: "7k2q",
  status: "out_of_credit",
  statusChangedAt: "2026-10-24T08:00:00.000Z",
  createdAt: "2026-10-24T08:00:00.000Z",
  updatedAt: "2026-10-24T08:00:00.000Z",
  balance: { kind: "amounts", amounts: [{ currency: "USD", amount: "7.5" }] },
};

describe("createBotCredentialApi 失败归一", () => {
  afterEach(() => vi.restoreAllMocks());

  function respond(status: number, body: unknown) {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
  }

  async function failureOf(run: () => Promise<unknown>) {
    try {
      await run();
    } catch (error) {
      return error instanceof BotCredentialError ? error.failure : error;
    }
    throw new Error("expected failure");
  }

  const api = createBotCredentialApi("https://bot.test", "token");
  const save = () => api.add({ provider: "openai", apiKey: "sk-x" });

  it.each([
    [422, "INVALID_KEY", "invalid_key"],
    [422, "OUT_OF_CREDIT", "out_of_credit"],
    [422, "MODEL_NOT_ALLOWED", "model_not_allowed"],
    [503, "RATE_LIMITED", "rate_limited"],
    [404, "NO_CREDENTIAL", "no_credential"],
    [409, "CREDENTIAL_EXISTS", "credential_exists"],
    [409, "CREDENTIAL_IN_USE", "credential_in_use"],
    [500, "INTERNAL_ERROR", "server_error"],
    [400, "INVALID_PROVIDER", "server_error"],
  ])("%i %s → %s", async (status, error, failure) => {
    respond(status, { error });
    expect(await failureOf(save)).toBe(failure);
  });

  it("401 → session_invalid", async () => {
    respond(401, { error: "SESSION_INVALID" });
    expect(await failureOf(() => api.list())).toBe("session_invalid");
  });

  it("POST 带 Bearer 与请求体，成功回凭证", async () => {
    let sent: { method: string; authorization: string | null; body: unknown } | undefined;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const request = input as Request;
      sent = {
        method: request.method,
        authorization: request.headers.get("authorization"),
        body: JSON.parse(await request.text()),
      };
      return new Response(JSON.stringify({ credential: CREDENTIAL }), {
        headers: { "content-type": "application/json" },
      });
    });
    expect((await save()).keyLast4).toBe("7k2q");
    expect(sent).toEqual({
      method: "POST",
      authorization: "Bearer token",
      body: { provider: "openai", apiKey: "sk-x" },
    });
  });
});

describe("createBotCredentialApi 写请求", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubFetch(status: number, body?: unknown) {
    let sent: { method: string; url: string; text: string } | undefined;
    vi.stubGlobal("fetch", async (request: Request) => {
      sent = { method: request.method, url: request.url, text: await request.text() };
      return new Response(body === undefined ? null : JSON.stringify(body), { status });
    });
    return () => {
      if (sent === undefined) throw new Error("no request");
      return sent;
    };
  }

  const api = createBotCredentialApi("https://bot.test", "token");

  it("断开不带替代：DELETE 没有 body", async () => {
    const sent = stubFetch(204);
    await api.remove({ credentialId: "c1" });
    expect(sent()).toEqual({
      method: "DELETE",
      url: "https://bot.test/v1/credentials/c1",
      text: "",
    });
  });

  it("断开带替代：DELETE 不带体，替代走查询串（SIG-228）", async () => {
    const sent = stubFetch(204);
    const replacement = { credentialId: "c2", modelId: "gpt-6-luna" };
    await api.remove({ credentialId: "c1", replacement });
    expect(sent()).toEqual({
      method: "DELETE",
      url: "https://bot.test/v1/credentials/c1?replacementCredentialId=c2&replacementModelId=gpt-6-luna",
      text: "",
    });
  });

  it("换 key 带替代模型：body 带 replacementModelId，不带 credentialId", async () => {
    const sent = stubFetch(200, { credential: CREDENTIAL });
    await api.rotate({
      credentialId: "c1",
      apiKey: "sk-new",
      replacementModelId: "deepseek-flash",
    });
    expect(JSON.parse(sent().text)).toEqual({
      apiKey: "sk-new",
      replacementModelId: "deepseek-flash",
    });
  });
});
