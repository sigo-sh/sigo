import { generateText, stepCountIs, streamText, tool } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { PRESET_PROVIDERS } from "@sigla/agent-tooling";

import { providerCatalog } from "../../domain/value-objects/model/modelCatalog";
import { createFakeProviders, fakeApiKey } from "../../testing/fakeProviders";
import { BOT_USER_AGENT, createLanguageModel, providerBaseUrl } from "./providerClient";

function kimiModel(fetcher: typeof fetch) {
  return createLanguageModel({
    provider: "kimi",
    region: "intl",
    apiKey: fakeApiKey("kimi", "ok"),
    modelId: "kimi-k3.1-pro",
    transport: { fetch: fetcher },
  });
}

const ping = tool({
  description: "Check.",
  inputSchema: z.object({}),
  execute: () => Promise.resolve({ ok: true }),
});

type RecordedMessage = {
  readonly role: string;
  readonly tool_calls?: unknown;
  readonly reasoning_content?: unknown;
};

describe("Kimi adapter（Chat Completions）", () => {
  it("tool 轮次把 reasoning_content 回传给下一次请求", async () => {
    const providers = createFakeProviders();
    const result = streamText({
      model: kimiModel(providers.fetch),
      prompt: "[tool:ping]",
      tools: { ping },
      stopWhen: stepCountIs(2),
      maxRetries: 0,
    });
    expect(await result.text).toContain("Done after 1 tool results");

    expect(providers.requests).toHaveLength(2);
    const messages = providers.requests[1]?.body?.["messages"] as RecordedMessage[];
    const assistant = messages.find((message) => message.role === "assistant");
    expect(assistant?.tool_calls).toBeDefined();
    expect(assistant?.reasoning_content).toBe("The user needs a tool here.");
  });

  it("每次请求都带 reasoning_effort: low，流式要 usage", async () => {
    const providers = createFakeProviders();
    const result = streamText({
      model: kimiModel(providers.fetch),
      prompt: "hello",
      maxRetries: 0,
    });
    await result.text;
    expect(providers.requests[0]?.body).toMatchObject({
      reasoning_effort: "low",
      stream_options: { include_usage: true },
    });
    expect((await result.usage).outputTokens).toBeGreaterThan(0);
  });

  it("验活形态（非流式 + max_tokens: 1）同样带档位", async () => {
    const providers = createFakeProviders();
    await generateText({
      model: kimiModel(providers.fetch),
      prompt: "ping",
      maxOutputTokens: 1,
      maxRetries: 0,
    });
    expect(providers.requests[0]?.body).toMatchObject({
      max_tokens: 1,
      reasoning_effort: "low",
    });
  });
});

describe("GLM adapter", () => {
  it("同 Kimi 带 reasoning_effort: low（SIGLA-1670 定档）", async () => {
    const providers = createFakeProviders();
    await generateText({
      model: createLanguageModel({
        provider: "glm",
        region: "cn",
        apiKey: fakeApiKey("glm", "ok"),
        modelId: "glm-5.3",
        transport: { fetch: providers.fetch },
      }),
      prompt: "ping",
      maxRetries: 0,
    });
    expect(providers.requests[0]?.host).toBe("open.bigmodel.cn");
    expect(providers.requests[0]?.body).toMatchObject({ reasoning_effort: "low" });
  });
});

describe("providerBaseUrl", () => {
  it("按区域取目录地址；部署覆盖对该服务商全部区域生效", () => {
    expect(providerBaseUrl("kimi", "cn", {})).toBe("https://api.moonshot.cn/v1");
    expect(providerBaseUrl("kimi", "intl", {})).toBe("https://api.moonshot.ai/v1");
    expect(providerBaseUrl("deepseek", null, {})).toBe("https://api.deepseek.com");
    const transport = { baseURLs: { kimi: "https://proxy.example/v1" } };
    expect(providerBaseUrl("kimi", "cn", transport)).toBe("https://proxy.example/v1");
  });
});

function goModel(fetcher: typeof fetch, modelId: string, threadId: string | null = "thread-1") {
  return createLanguageModel({
    provider: "opencode_go",
    region: null,
    apiKey: fakeApiKey("opencode_go", "ok"),
    modelId,
    threadId,
    transport: { fetch: fetcher },
  });
}

describe("所有预设服务商的出站请求带 User-Agent: Sigla-Bot/<版本>（ADR-0287 §4）", () => {
  it.each(PRESET_PROVIDERS)("%s", async (provider) => {
    const providers = createFakeProviders();
    const entry = providerCatalog(provider);
    await generateText({
      model: createLanguageModel({
        provider,
        region: entry.endpoints[0].region,
        apiKey: fakeApiKey(provider, "ok"),
        modelId: entry.defaultChatModel,
        threadId: "thread-1",
        transport: { fetch: providers.fetch },
      }),
      prompt: "ping",
      maxOutputTokens: 16,
      maxRetries: 0,
    });
    expect(providers.requests[0]?.headers["user-agent"]).toBe(BOT_USER_AGENT);
    expect(BOT_USER_AGENT).toMatch(/^Sigla-Bot\/\d+\.\d+\.\d+$/);
  });
});

describe("OpenCode Go adapter（ADR-0287 §4）", () => {
  async function sessionOf(modelId: string, threadId: string | null) {
    const providers = createFakeProviders();
    await generateText({
      model: goModel(providers.fetch, modelId, threadId),
      prompt: "ping",
      maxRetries: 0,
    });
    expect(providers.requests[0]?.host).toBe("opencode.ai");
    expect(providers.requests[0]?.path).toBe("/inference/go/openai/v1/chat/completions");
    return providers.requests[0]?.headers["x-opencode-session"];
  }

  it("session 头是线程 id 的哈希：同线程稳定、不同线程不同、不含原始 id", async () => {
    const a1 = await sessionOf("deepseek-v4-pro", "thread-abc");
    const a2 = await sessionOf("glm-5.3", "thread-abc");
    const b = await sessionOf("deepseek-v4-pro", "thread-xyz");
    expect(a1).toMatch(/^[0-9a-f]{64}$/);
    expect(a1).toBe(a2);
    expect(b).not.toBe(a1);
    expect(a1).not.toContain("thread-abc");
  });

  it("没有线程（验活）用一次性值：每个模型实例各自随机", async () => {
    const first = await sessionOf("deepseek-v4-pro", null);
    const second = await sessionOf("deepseek-v4-pro", null);
    expect(first).toBeTruthy();
    expect(first).not.toBe(second);
  });

  it("推理档按模型：kimi-k3 不传 reasoning_effort，glm-5.3 传 low", async () => {
    const kimi = createFakeProviders();
    await generateText({ model: goModel(kimi.fetch, "kimi-k3"), prompt: "ping", maxRetries: 0 });
    expect(kimi.requests[0]?.body).not.toHaveProperty("reasoning_effort");
    const glm = createFakeProviders();
    await generateText({ model: goModel(glm.fetch, "glm-5.3"), prompt: "ping", maxRetries: 0 });
    expect(glm.requests[0]?.body).toMatchObject({ reasoning_effort: "low" });
  });

  it("流式 usage 的逐步 raw 里带 opencode.allowance", async () => {
    const providers = createFakeProviders();
    const result = streamText({
      model: goModel(providers.fetch, "deepseek-v4-pro"),
      prompt: "hello",
      maxRetries: 0,
    });
    await result.text;
    const steps = await result.steps;
    expect(JSON.stringify(steps[0]?.usage.raw)).toContain('"allowance":0.004');
  });
});
