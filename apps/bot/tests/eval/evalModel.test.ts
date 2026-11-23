// eval 的被测模型解析（SIGLA-2336）：OpenCode Go 只许跑 DeepSeek V4.1 Flash；每个请求带稳定的会话 id 与自己的 UA（OpenCode Go 不带就拒）；
// 上下文窗口按同一模型的在册条目定。不打网，fetch 用替身。
import { generateText } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { liveEvalModel, openCodeGoFetch, splitEvalModel } from "./evalModel";

const OPENCODE_GO_CHAT = "https://opencode.ai/inference/go/openai/v1/chat/completions";

/** OpenAI Chat Completions 的最小应答。 */
function chatResponse(): Response {
  return new Response(
    JSON.stringify({
      id: "chatcmpl-1",
      object: "chat.completion",
      created: 0,
      model: "deepseek-v4.1-flash",
      choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

const body = (messages: readonly { role: string; content: string }[]) =>
  JSON.stringify({ model: "deepseek-v4.1-flash", messages });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("splitEvalModel", () => {
  it("预设服务商照旧按 provider/modelId 拆", () => {
    expect(splitEvalModel("deepseek/deepseek-v4-pro")).toEqual({
      provider: "deepseek",
      modelId: "deepseek-v4-pro",
    });
  });

  it("OpenCode Go 的 V4.1 Flash：上下文窗口按同一模型的在册条目（OpenRouter 下登记）定", () => {
    expect(splitEvalModel("opencode-go/deepseek-v4.1-flash")).toEqual({
      provider: "openrouter",
      modelId: "deepseek/deepseek-v4.1-flash",
    });
  });

  it("OpenCode Go 只许 deepseek-v4.1-flash，别的模型直接报错", () => {
    expect(() => splitEvalModel("opencode-go/deepseek-v4-pro")).toThrow(/deepseek-v4\.1-flash/);
    expect(() => splitEvalModel("opencode-go/glm-5.3")).toThrow(/deepseek-v4\.1-flash/);
  });
});

describe("openCodeGoFetch", () => {
  it("补上会话 id 与 UA，原有请求头（鉴权）保留", async () => {
    const base = vi.fn<typeof fetch>(() => Promise.resolve(chatResponse()));
    await openCodeGoFetch(base)(OPENCODE_GO_CHAT, {
      method: "POST",
      headers: { authorization: "Bearer test-key" },
      body: body([{ role: "user", content: "hi" }]),
    });
    const headers = new Headers(base.mock.calls[0]?.[1]?.headers);
    expect(headers.get("authorization")).toBe("Bearer test-key");
    expect(headers.get("x-opencode-session")).toMatch(/^sigla-eval-[0-9a-f]{16}$/);
    expect(headers.get("user-agent")).toBe("sigla-eval/1.0");
  });

  it("同一段对话（开头的消息相同）的多轮共用一个会话 id，不同对话不同", async () => {
    const base = vi.fn<typeof fetch>(() => Promise.resolve(chatResponse()));
    const send = (messages: readonly { role: string; content: string }[]) =>
      openCodeGoFetch(base)(OPENCODE_GO_CHAT, { method: "POST", body: body(messages) });
    const opening = [
      { role: "system", content: "You are Sigla Bot." },
      { role: "user", content: "What is BTC doing?" },
    ];
    await send(opening);
    await send([...opening, { role: "assistant", content: "Let me check." }]);
    await send([opening[0]!, { role: "user", content: "Close my ETH position." }]);
    const session = (index: number) =>
      new Headers(base.mock.calls[index]?.[1]?.headers).get("x-opencode-session");
    expect(session(1)).toBe(session(0));
    expect(session(2)).not.toBe(session(0));
  });
});

describe("liveEvalModel（OpenCode Go）", () => {
  it("打 OpenCode Go 的 Chat Completions，模型 deepseek-v4.1-flash，带 key、会话 id 与 UA", async () => {
    vi.stubEnv("BOT_EVAL_API_KEY", "test-key");
    const fake = vi.fn<typeof fetch>(() => Promise.resolve(chatResponse()));
    vi.stubGlobal("fetch", fake);
    const { provider, modelId, model } = liveEvalModel("opencode-go/deepseek-v4.1-flash");
    expect({ provider, modelId }).toEqual({
      provider: "openrouter",
      modelId: "deepseek/deepseek-v4.1-flash",
    });
    const result = await generateText({ model, prompt: "Reply with OK" });
    expect(result.text).toBe("OK");
    const [url, init] = fake.mock.calls[0] ?? [];
    expect(String(url)).toBe(OPENCODE_GO_CHAT);
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: "deepseek-v4.1-flash" });
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe("Bearer test-key");
    expect(headers.get("x-opencode-session")).toMatch(/^sigla-eval-/);
    expect(headers.get("user-agent")).toBe("sigla-eval/1.0");
  });
});
