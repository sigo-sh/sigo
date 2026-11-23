import type {
  JSONValue,
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4Prompt,
  LanguageModelV4ToolResultOutput,
} from "@ai-sdk/provider";
import { wrapLanguageModel } from "ai";

import { TOOL_SEARCH_NAME, type ToolExposure, type ToolTransport } from "@sigla/agent-tooling";

// 把一个 step 的 tool 暴露按候选的传输落到请求上（ADR-0294 §7，SIGLA-2389）。harness 给的 `activeTools` 是各传输的并集，这里按传输裁剪：
// - `active_tools`：只留可见集；
// - `anthropic_deferred`：普通段 + 延迟段（`deferLoading`），`tool_search` 的结果改写成文本 + `tool_reference`，开请求级自动缓存。
// tools 数组保持 harness 给的注册序，同一授予下逐字节不变。

/** Anthropic 请求级自动缓存：断点随对话往后滚，每 step 读上一 step 写下的前缀。 */
const ANTHROPIC_AUTO_CACHE = { type: "ephemeral" } as const;

export function toolTransportModel(
  model: LanguageModelV4,
  transport: ToolTransport,
  exposure: ToolExposure,
): LanguageModelV4 {
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      transformParams: ({ params }) =>
        Promise.resolve(applyToolTransport(params, transport, exposure)),
    },
  });
}

export function applyToolTransport(
  params: LanguageModelV4CallOptions,
  transport: ToolTransport,
  exposure: ToolExposure,
): LanguageModelV4CallOptions {
  const tools = params.tools ?? [];
  if (transport === "active_tools") {
    return {
      ...params,
      tools: tools.filter((tool) => tool.type !== "function" || exposure.visible.has(tool.name)),
    };
  }
  return {
    ...params,
    tools: tools.flatMap((tool) => {
      if (tool.type !== "function" || exposure.eager.has(tool.name)) return [tool];
      if (!exposure.deferred.has(tool.name)) return [];
      return [
        {
          ...tool,
          providerOptions: {
            ...tool.providerOptions,
            anthropic: { ...tool.providerOptions?.["anthropic"], deferLoading: true },
          },
        },
      ];
    }),
    prompt: withToolReferences(params.prompt, exposure),
    providerOptions: {
      ...params.providerOptions,
      anthropic: { ...params.providerOptions?.["anthropic"], cacheControl: ANTHROPIC_AUTO_CACHE },
    },
  };
}

/**
 * `tool_search` 的结果：本请求里发了定义的加载项去掉 schema（定义已在 tools 里），延迟段里仍在已加载集的各给一个 `tool_reference`。
 * - 引用只指本请求发了延迟定义的——指向 tools 里没有的名字整个请求 400（spike Q3d），授予下调后历史里的旧结果因此不会把请求打挂。
 * - 带引用的 `tool_result` 只能放引用，混进文字整个请求 400（「Tool definitions … cannot be mixed with other content」，SDK 端到端复核
 *   实测）：结果的 JSON 文本改放进紧随其后的一段 user 文字，Anthropic 把它与 `tool_result` 并进同一条 user 消息。
 */
function withToolReferences(
  prompt: LanguageModelV4Prompt,
  exposure: ToolExposure,
): LanguageModelV4Prompt {
  return prompt.flatMap((message): LanguageModelV4Prompt => {
    if (message.role !== "tool") return [message];
    const notes: string[] = [];
    const content = message.content.map((part) => {
      if (part.type !== "tool-result" || part.toolName !== TOOL_SEARCH_NAME) return part;
      const referenced = referencedOutput(part.output, exposure);
      if (referenced.note !== null) notes.push(referenced.note);
      return { ...part, output: referenced.output };
    });
    return notes.length === 0
      ? [{ ...message, content }]
      : [
          { ...message, content },
          { role: "user", content: notes.map((text) => ({ type: "text", text })) },
        ];
  });
}

function referencedOutput(
  output: LanguageModelV4ToolResultOutput,
  exposure: ToolExposure,
): { readonly output: LanguageModelV4ToolResultOutput; readonly note: string | null } {
  const unchanged = { output, note: null };
  if (output.type !== "json") return unchanged;
  const value = output.value;
  if (typeof value !== "object" || value === null || !("tools" in value)) return unchanged;
  const listed = value["tools"];
  if (!Array.isArray(listed)) return unchanged;
  const references: string[] = [];
  const tools = listed.map((tool: JSONValue): JSONValue => {
    const field =
      typeof tool === "object" && tool !== null && !Array.isArray(tool)
        ? (tool as Readonly<Record<string, JSONValue | undefined>>)["name"]
        : null;
    const name = typeof field === "string" ? field : null;
    if (name === null) return tool;
    // 早先加载、现已淘汰的不再引用（引用即把定义交给模型），要用得重新加载
    if (exposure.deferred.has(name) && exposure.callable.has(name)) references.push(name);
    return exposure.deferred.has(name) || exposure.eager.has(name) ? { name } : tool;
  });
  const slimmed = { ...value, tools };
  if (references.length === 0) return { output: { type: "json", value: slimmed }, note: null };
  return {
    output: {
      type: "content",
      value: references.map((toolName) => ({
        type: "custom" as const,
        providerOptions: { anthropic: { type: "tool-reference", toolName } },
      })),
    },
    note: `${TOOL_SEARCH_NAME} result: ${JSON.stringify(slimmed)}`,
  };
}
