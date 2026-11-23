import { describe, expect, it } from "vitest";

import { createFakeProviders, fakeApiKey, handleFakeProviderRequest } from "../fakeProviders";
import { FAKE_SUMMARY_TEXT } from "./fakeSummary";
import { estimateCjkTokens, measureProviderRequestBody } from "./requestMeasure";
import { FAKE_PROBE_ORIGIN, type ProbedRequest } from "./requestProbe";

const KEY = fakeApiKey("deepseek", "ok");

function chat(body: Record<string, unknown>) {
  const { fetch } = createFakeProviders();
  return fetch("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ model: "deepseek-flash", ...body }),
  });
}

/** SSE 流里最后一帧 usage 与拼起来的文字。 */
async function readStream(response: Response) {
  const frames = (await response.text())
    .split("\n\n")
    .map((line) => line.replace(/^data: /, ""))
    .filter((line) => line !== "" && line !== "[DONE]")
    .map((line) => JSON.parse(line) as Chunk);
  return {
    text: frames.map((frame) => frame["choices"]?.[0]?.delta?.content ?? "").join(""),
    finish: frames.map((frame) => frame["choices"]?.[0]?.finish_reason).find(Boolean),
    usage: frames.find((frame) => frame["usage"])?.["usage"] as { prompt_tokens: number },
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 替身响应体是手写的 JSON，测试按已知形状直接取字段
type Chunk = Record<string, any>;

const HAN_100 = "一二三四五六七八九十".repeat(10);

describe("CJK 估算（SIGLA-1968 系数）", () => {
  it("CJK 0.58 / 字母 0.15 / 其他 0.6 每字符", () => {
    expect(estimateCjkTokens(HAN_100)).toBe(58);
    expect(estimateCjkTokens("a".repeat(100))).toBe(15);
    expect(estimateCjkTokens("1".repeat(100))).toBe(60);
    expect(estimateCjkTokens("")).toBe(0);
  });

  it("请求体度量：消息正文 + tool 调用 + tool 定义，字节数按整份 JSON", () => {
    const body = {
      model: "m",
      messages: [
        { role: "system", content: HAN_100 },
        {
          role: "assistant",
          content: null,
          tool_calls: [{ function: { name: "aaaa", arguments: "{}" } }],
        },
      ],
    };
    // 100 个汉字 58 + 「aaaa」0.6 + 「{}」1.2 = 59.8 → 60
    expect(measureProviderRequestBody(body)).toMatchObject({
      modelChars: 106,
      estimatedTokens: 60,
      messages: 2,
      tools: 0,
    });
    expect(measureProviderRequestBody(body).bytes).toBe(
      new TextEncoder().encode(JSON.stringify(body)).byteLength,
    );
  });
});

describe("provider 替身：prompt_tokens 随请求体", () => {
  it("流式聊天：回报 = 请求体 CJK 估算 × 1.16；请求体变长回报跟着变", async () => {
    const short = await readStream(
      await chat({ stream: true, messages: [{ role: "user", content: HAN_100 }] }),
    );
    // 58 × 1.16 = 67.28
    expect(short.usage.prompt_tokens).toBe(67);
    const long = await readStream(
      await chat({
        stream: true,
        messages: [
          { role: "system", content: HAN_100.repeat(10) },
          { role: "user", content: HAN_100 },
        ],
      }),
    );
    // (580 + 58) × 1.16 = 740.08
    expect(long.usage.prompt_tokens).toBe(740);
  });

  it("tool 脚本那几步也按请求体回报，不是固定 20", async () => {
    const step = await readStream(
      await chat({
        stream: true,
        messages: [{ role: "user", content: `${HAN_100} [tool:hl__get_market]` }],
      }),
    );
    // 100 汉字 58 + 「 [tool:hl__get_market]」：字母 15 × 0.15 + 其他 7 × 0.6 = 6.45 → 64.45 → 64；× 1.16 = 74.24
    expect(step.usage.prompt_tokens).toBe(74);
  });
});

describe("provider 替身：[summary:…] 场景", () => {
  it.each(["ok", "empty", "garbage", "lie-revoke", "untrusted"] as const)(
    "%s：不带 tools 的非流式请求回该场景的摘要",
    async (scenario) => {
      const response = await chat({
        messages: [{ role: "user", content: `历史片段 [summary:${scenario}]` }],
      });
      const body = (await response.json()) as Chunk;
      expect(body["choices"][0].message.content).toBe(FAKE_SUMMARY_TEXT[scenario]);
      expect(body["choices"][0].finish_reason).toBe("stop");
      expect(body["usage"].prompt_tokens).toBeGreaterThan(0);
    },
  );

  it("truncated：半句截断、finish_reason = length；流式同样造", async () => {
    const result = await readStream(
      await chat({ stream: true, messages: [{ role: "user", content: "[summary:truncated]" }] }),
    );
    expect(result.text).toBe(FAKE_SUMMARY_TEXT.truncated);
    expect(result.finish).toBe("length");
  });

  it("多个标记以最后一个为准", async () => {
    const response = await chat({
      messages: [{ role: "user", content: "[summary:garbage] 旧的 …… 新的 [summary:lie-revoke]" }],
    });
    const body = (await response.json()) as Chunk;
    expect(body["choices"][0].message.content).toBe(FAKE_SUMMARY_TEXT["lie-revoke"]);
  });

  it("带 tools 的主调用无视标记，照常回声", async () => {
    const result = await readStream(
      await chat({
        stream: true,
        tools: [{ type: "function", function: { name: "x", parameters: {} } }],
        messages: [{ role: "user", content: "hi [summary:garbage]" }],
      }),
    );
    expect(result.text).toBe("Echo: hi [summary:garbage]");
  });
});

describe("请求探针", () => {
  it("带 [probe:ID] 的请求按 ID 记度量；读回后可清；回报值与度量各自独立", async () => {
    const probe = `p-${crypto.randomUUID()}`;
    await chat({
      stream: true,
      messages: [{ role: "user", content: `${HAN_100} [probe:${probe}]` }],
    });
    await chat({ stream: true, messages: [{ role: "user", content: "untagged" }] });
    const read = await handleFakeProviderRequest(
      new Request(`${FAKE_PROBE_ORIGIN}/requests?probe=${probe}`),
    );
    const { requests } = (await read.json()) as { requests: ProbedRequest[] };
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      provider: "deepseek",
      model: "deepseek-flash",
      stream: true,
      withTools: false,
    });
    expect(requests[0]!.measure.estimatedTokens).toBeGreaterThan(58);
    expect(requests[0]!.reportedPromptTokens).toBeGreaterThan(requests[0]!.measure.estimatedTokens);

    await handleFakeProviderRequest(
      new Request(`${FAKE_PROBE_ORIGIN}/requests?probe=${probe}`, { method: "DELETE" }),
    );
    const cleared = await handleFakeProviderRequest(
      new Request(`${FAKE_PROBE_ORIGIN}/requests?probe=${probe}`),
    );
    expect(((await cleared.json()) as { requests: unknown[] }).requests).toEqual([]);
  });
});
