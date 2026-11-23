// SIGLA-2389 spike：OpenAI Responses 的 client 执行 tool_search + namespace 延迟。
// 本地没有 OpenAI 直连 key（只有 BOT_TEST_OPEN_ROUTER_API_KEY），只能经 OpenRouter 的 /api/v1/responses 探一次：
// OpenRouter 把 `type: "tool_search"` 从 tools 里丢掉（响应回显的 tools 只剩 namespace），模型看不到搜索 tool。
// 有了 BOT_TEST_OPENAI_API_KEY 后改打 https://api.openai.com/v1/responses 重做三项（见 FINDINGS「OpenAI」）。
// 用法：BOT_TEST_OPEN_ROUTER_API_KEY=… node openai.mjs
const KEY = process.env.BOT_TEST_OPEN_ROUTER_API_KEY;
if (!KEY) throw new Error("BOT_TEST_OPEN_ROUTER_API_KEY 未设置");

const res = await fetch("https://openrouter.ai/api/v1/responses", {
  method: "POST",
  headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
  body: JSON.stringify({
    model: "openai/gpt-5.4",
    provider: { order: ["openai"], allow_fallbacks: false },
    parallel_tool_calls: false,
    store: false,
    tools: [
      {
        type: "tool_search",
        execution: "client",
        description: "Search loadable tools by keyword.",
        parameters: {
          type: "object",
          properties: { query: { type: "string" } },
          required: ["query"],
          additionalProperties: false,
        },
      },
      {
        type: "namespace",
        name: "weather",
        description: "Weather data",
        tools: [
          {
            type: "function",
            name: "get_weather",
            description: "Get current weather for a city",
            parameters: {
              type: "object",
              properties: { city: { type: "string" } },
              required: ["city"],
              additionalProperties: false,
            },
            defer_loading: true,
          },
        ],
      },
    ],
    input: [{ role: "user", content: "What's the weather in Paris?" }],
  }),
});
const json = await res.json();
console.log("status", res.status);
console.log(
  "echoed tool types",
  json.tools?.map((tool) => tool.type),
);
console.log(
  "output item types",
  json.output?.map((item) => item.type),
);
