import type {
  LanguageModelV4CallOptions,
  LanguageModelV4FunctionTool,
  LanguageModelV4Prompt,
} from "@ai-sdk/provider";
import { describe, expect, it } from "vitest";

import { planToolExposure } from "@sigla/agent-tooling";

import { applyToolTransport } from "./toolTransportModel";

function fn(name: string): LanguageModelV4FunctionTool {
  return {
    type: "function",
    name,
    description: `${name} description`,
    inputSchema: { type: "object", properties: {} },
  };
}

const TOOLS = ["core_a", "hl__a", "hl__b", "gcal__x", "tool_search"].map(fn);

function searchResult(names: readonly string[]): LanguageModelV4Prompt {
  return [
    { role: "user", content: [{ type: "text", text: "load" }] },
    {
      role: "assistant",
      content: [{ type: "tool-call", toolCallId: "c1", toolName: "tool_search", input: {} }],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "c1",
          toolName: "tool_search",
          output: {
            type: "json",
            value: {
              tools: names.map((name) => ({
                name,
                description: "d",
                inputSchema: { type: "object" },
              })),
              message: "loaded",
            },
          },
        },
      ],
    },
  ];
}

function params(prompt: LanguageModelV4Prompt): LanguageModelV4CallOptions {
  return { prompt, tools: TOOLS };
}

describe("applyToolTransport：active_tools", () => {
  it("只留本 step 可见的；历史原样", () => {
    const exposure = planToolExposure({
      visible: ["core_a", "hl__a", "tool_search"],
      loadable: ["hl__a", "hl__b", "gcal__x"],
      loaded: new Set(["hl__a"]),
      runStartLoaded: new Set(),
    });
    const prompt = searchResult(["hl__a"]);
    const out = applyToolTransport(params(prompt), "active_tools", exposure);
    expect(out.tools?.map((tool) => tool.name)).toEqual(["core_a", "hl__a", "tool_search"]);
    expect(out.prompt).toBe(prompt);
    expect(out.providerOptions).toBeUndefined();
  });
});

describe("applyToolTransport：anthropic_deferred", () => {
  const before = planToolExposure({
    visible: ["core_a", "tool_search"],
    loadable: ["hl__a", "hl__b", "gcal__x"],
    loaded: new Set(),
    runStartLoaded: new Set(),
  });
  const after = planToolExposure({
    visible: ["core_a", "hl__a", "tool_search"],
    loadable: ["hl__a", "hl__b", "gcal__x"],
    loaded: new Set(["hl__a"]),
    runStartLoaded: new Set(),
  });

  it("可加载的带 deferLoading，tools 保持注册序；加载新 tool 前后 tools 段逐字节相同", () => {
    const first = applyToolTransport(
      params([{ role: "user", content: [{ type: "text", text: "hi" }] }]),
      "anthropic_deferred",
      before,
    );
    const second = applyToolTransport(params(searchResult(["hl__a"])), "anthropic_deferred", after);
    expect(first.tools?.map((tool) => tool.name)).toEqual(TOOLS.map((tool) => tool.name));
    expect(
      first.tools
        ?.filter(
          (tool) =>
            tool.type === "function" &&
            tool.providerOptions?.["anthropic"]?.["deferLoading"] === true,
        )
        .map((tool) => tool.name),
    ).toEqual(["hl__a", "hl__b", "gcal__x"]);
    expect(JSON.stringify(second.tools)).toBe(JSON.stringify(first.tools));
  });

  it("开请求级自动缓存", () => {
    const out = applyToolTransport(params(searchResult([])), "anthropic_deferred", before);
    expect(out.providerOptions?.["anthropic"]).toEqual({ cacheControl: { type: "ephemeral" } });
  });

  it("tool_search 结果：tool_result 只放仍在已加载集的延迟项的 tool_reference，去掉 schema 的 JSON 文本紧随其后放进 user 文字", () => {
    const out = applyToolTransport(
      params(searchResult(["hl__a", "hl__b"])),
      "anthropic_deferred",
      after,
    );
    const tool = out.prompt[2];
    if (tool?.role !== "tool") throw new Error("expected tool message");
    const [part] = tool.content;
    if (part?.type !== "tool-result") throw new Error("expected tool result");
    // hl__b 早先加载、现已淘汰：不引用（要用得重新加载）；引用不能与文字混在同一个 tool_result 里（真 API 400）
    expect(part.output).toEqual({
      type: "content",
      value: [
        {
          type: "custom",
          providerOptions: { anthropic: { type: "tool-reference", toolName: "hl__a" } },
        },
      ],
    });
    expect(out.prompt[3]).toEqual({
      role: "user",
      content: [
        {
          type: "text",
          text: `tool_search result: ${JSON.stringify({
            tools: [{ name: "hl__a" }, { name: "hl__b" }],
            message: "loaded",
          })}`,
        },
      ],
    });
    expect(out.prompt).toHaveLength(4);
  });

  it("历史里引用的 tool 已不可加载（授予下调）：不发定义也不引用，请求不会因未知引用 400", () => {
    const revoked = planToolExposure({
      visible: ["core_a", "tool_search"],
      loadable: ["hl__b", "gcal__x"],
      loaded: new Set(),
      runStartLoaded: new Set(),
    });
    const out = applyToolTransport(params(searchResult(["hl__a"])), "anthropic_deferred", revoked);
    expect(out.tools?.map((tool) => tool.name)).not.toContain("hl__a");
    const tool = out.prompt[2];
    if (tool?.role !== "tool" || tool.content[0]?.type !== "tool-result") throw new Error("shape");
    // 没有可引用的：照旧是 JSON 结果，不另起 user 文字
    expect(tool.content[0].output).toEqual({
      type: "json",
      value: {
        tools: [{ name: "hl__a", description: "d", inputSchema: { type: "object" } }],
        message: "loaded",
      },
    });
    expect(out.prompt).toHaveLength(3);
  });
});
