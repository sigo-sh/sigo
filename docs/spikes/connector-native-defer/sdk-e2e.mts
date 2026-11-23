// SIGLA-2389：实现落地后的端到端复核——真 `@ai-sdk/anthropic` + Sigla 的 `toolTransportModel`，经 OpenRouter 的 Anthropic 兼容端点打真 API。
// 验：AI SDK 把 deferLoading / tool-reference / 请求级 cacheControl 编成 Messages 线格式且 API 接受；加载新 tool 后 tools 段逐字节不变、缓存命中。
// 用法（仓库根）：BOT_TEST_OPEN_ROUTER_API_KEY=… pnpm -F @sigla/bot exec tsx ../../docs/spikes/connector-native-defer/sdk-e2e.mts
import { createHash } from "node:crypto";

import { createAnthropic } from "@ai-sdk/anthropic";
import { jsonSchema, stepCountIs, streamText, tool } from "ai";

import { planToolExposure } from "../../../contexts/bot/src/domain/tools/toolTransport";
import { toolTransportModel } from "../../../contexts/bot/src/infrastructure/model-providers/toolTransportModel";

const KEY = process.env["BOT_TEST_OPEN_ROUTER_API_KEY"];
if (!KEY) throw new Error("BOT_TEST_OPEN_ROUTER_API_KEY 未设置");

const sent: { tools: string; deferred: string[]; references: string[]; cache: unknown }[] = [];
const anthropic = createAnthropic({
  baseURL: "https://openrouter.ai/api/v1",
  apiKey: KEY,
  headers: { authorization: `Bearer ${KEY}` },
  fetch: async (input, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, any>;
    sent.push({
      tools: createHash("sha256").update(JSON.stringify(body.tools)).digest("hex").slice(0, 12),
      deferred: body.tools.filter((t: any) => t.defer_loading).map((t: any) => t.name),
      references: JSON.stringify(body.messages).match(/"tool_name":"[a-z_]+"/g) ?? [],
      cache: body.cache_control,
    });
    // 钉 Anthropic 上游
    body.provider = { order: ["anthropic"], allow_fallbacks: false };
    return fetch(input, { ...init, body: JSON.stringify(body) });
  },
});
const base = anthropic("anthropic/claude-sonnet-4.5");

const loaded = new Set<string>();
const weatherSchema = jsonSchema<{ city: string }>({
  type: "object",
  properties: { city: { type: "string" } },
  required: ["city"],
});
const tools = {
  get_time: tool({
    description: "Current UTC time.",
    inputSchema: jsonSchema({ type: "object", properties: {} }),
    execute: async () => "12:00Z",
  }),
  get_weather: tool({
    description: "Get the current weather for a city.",
    inputSchema: weatherSchema,
    execute: async ({ city }) => `${city}: 18°C, cloudy`,
  }),
  get_stock_price: tool({
    description: "Get the latest stock price for a ticker.",
    inputSchema: jsonSchema({ type: "object", properties: { ticker: { type: "string" } } }),
    execute: async () => "190",
  }),
  tool_search: tool({
    description: "Load tools by name. Loadable: get_weather, get_stock_price.",
    inputSchema: jsonSchema<{ names: string[] }>({
      type: "object",
      properties: { names: { type: "array", items: { type: "string" } } },
      required: ["names"],
    }),
    execute: async ({ names }) => {
      for (const name of names) loaded.add(name);
      return {
        tools: names.map((name) => ({ name, description: "…", inputSchema: { type: "object" } })),
        message: "These tools are loaded; call them by name from your next step.",
      };
    },
  }),
};
const loadable = ["get_weather", "get_stock_price"];

const result = streamText({
  model: base,
  system:
    "You are a terse assistant. Use tool_search to load a tool before calling it.\n" +
    Array.from({ length: 600 }, (_, i) => `Reference rule ${i}: keep answers short and factual.`).join("\n"),
  prompt: "What's the weather in Paris?",
  tools,
  stopWhen: stepCountIs(5),
  prepareStep: () => {
    const exposure = planToolExposure({
      visible: ["get_time", ...loaded, "tool_search"],
      loadable,
      loaded,
      runStartLoaded: new Set(),
    });
    return {
      model: toolTransportModel(base, "anthropic_deferred", exposure),
      activeTools: [...new Set([...exposure.visible, ...exposure.eager, ...exposure.deferred])] as (keyof typeof tools)[],
    };
  },
});
await result.consumeStream();
const steps = await result.steps;
steps.forEach((step, index) => {
  console.log(
    `step ${index + 1}`,
    sent[index],
    "calls:",
    step.toolCalls.map((call) => call.toolName),
    "cacheRead:",
    step.usage.inputTokenDetails.cacheReadTokens,
    "cacheWrite:",
    step.usage.inputTokenDetails.cacheWriteTokens,
  );
});
console.log("final:", (await result.text).slice(0, 120));
