// SIGLA-2389 spike：Anthropic 原生延迟加载（defer_loading + 自建搜索 tool 回 tool_reference）。
// 经 OpenRouter 的 Anthropic 兼容端点 /api/v1/messages，钉 Anthropic 上游（不回落 Bedrock / Vertex）。
// 用法：BOT_TEST_OPEN_ROUTER_API_KEY=… node anthropic.mjs [model]
const KEY = process.env.BOT_TEST_OPEN_ROUTER_API_KEY;
if (!KEY) throw new Error("BOT_TEST_OPEN_ROUTER_API_KEY 未设置");
const MODEL = process.argv[2] ?? "anthropic/claude-sonnet-4.5";

async function call(body) {
  const res = await fetch("https://openrouter.ai/api/v1/messages", {
    method: "POST",
    headers: {
      authorization: `Bearer ${KEY}`,
      "content-type": "application/json",
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 300,
      provider: { order: ["anthropic"], allow_fallbacks: false },
      ...body,
    }),
  });
  const json = await res.json();
  return { status: res.status, json };
}

// 缓存前缀要过最小可缓存长度：系统提示灌 ~6k token 的稳定文本，断点打在系统块末尾。
const SYSTEM = [
  {
    type: "text",
    text:
      "You are a trading assistant. Use tool_search to discover tools before using any tool you cannot see.\n" +
      Array.from(
        { length: 600 },
        (_, i) => `Reference rule ${i}: keep answers short and factual.`,
      ).join("\n"),
    cache_control: { type: "ephemeral" },
  },
];
const SEARCH = {
  name: "tool_search",
  description: "Search loadable tools by keyword. Returns tool references to load.",
  input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
};
const WEATHER = {
  name: "get_weather",
  description: "Get the current weather for a city.",
  input_schema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
  defer_loading: true,
};
const STOCK = {
  name: "get_stock_price",
  description: "Get the latest stock price for a ticker.",
  input_schema: {
    type: "object",
    properties: { ticker: { type: "string" } },
    required: ["ticker"],
  },
  defer_loading: true,
};
const usage = (r) =>
  r.json.usage
    ? {
        input: r.json.usage.input_tokens,
        cacheWrite: r.json.usage.cache_creation_input_tokens,
        cacheRead: r.json.usage.cache_read_input_tokens,
      }
    : r.json;
const blocks = (r) =>
  (r.json.content ?? []).map((b) => (b.type === "tool_use" ? `tool_use:${b.name}` : b.type));

const USER = [{ role: "user", content: "What's the weather in Paris?" }];

console.log("== Q1 缓存：延迟定义增减不使前缀失效 ==");
const warm = await call({ system: SYSTEM, tools: [SEARCH, WEATHER], messages: USER });
console.log("warm      ", warm.status, usage(warm), blocks(warm));
const same = await call({ system: SYSTEM, tools: [SEARCH, WEATHER], messages: USER });
console.log("same tools", same.status, usage(same));
const added = await call({ system: SYSTEM, tools: [SEARCH, WEATHER, STOCK], messages: USER });
console.log("+deferred ", added.status, usage(added));
const removed = await call({ system: SYSTEM, tools: [SEARCH], messages: USER });
console.log("-deferred ", removed.status, usage(removed));
const promoted = await call({
  system: SYSTEM,
  tools: [SEARCH, { ...WEATHER, defer_loading: false }],
  messages: USER,
});
console.log("defer→eager", promoted.status, usage(promoted));

console.log("== Q2 tool_reference 在后续轮次仍可调用 ==");
const t1 = await call({ system: SYSTEM, tools: [SEARCH, WEATHER, STOCK], messages: USER });
const searchUse = t1.json.content.find((b) => b.type === "tool_use");
console.log("turn1", blocks(t1), searchUse?.input);
const history = [
  ...USER,
  { role: "assistant", content: t1.json.content },
  {
    role: "user",
    content: [
      {
        type: "tool_result",
        tool_use_id: searchUse.id,
        content: [{ type: "tool_reference", tool_name: "get_weather" }],
      },
    ],
  },
];
const t2 = await call({ system: SYSTEM, tools: [SEARCH, WEATHER, STOCK], messages: history });
const weatherUse = t2.json.content.find((b) => b.type === "tool_use");
console.log("turn2", t2.status, blocks(t2), weatherUse?.input, usage(t2));
const history2 = [
  ...history,
  { role: "assistant", content: t2.json.content },
  {
    role: "user",
    content: [
      { type: "tool_result", tool_use_id: weatherUse.id, content: "Paris: 18°C, cloudy" },
      { type: "text", text: "Thanks. And the weather in London? Do not search again." },
    ],
  },
];
const t3 = await call({ system: SYSTEM, tools: [SEARCH, WEATHER, STOCK], messages: history2 });
console.log(
  "turn3",
  t3.status,
  blocks(t3),
  t3.json.content?.find((b) => b.type === "tool_use")?.input,
  usage(t3),
);

console.log("== Q3 调用未加载的延迟 tool ==");
// a) 指名让模型直接调（不给 reference）
const direct = await call({
  system: SYSTEM,
  tools: [SEARCH, WEATHER, STOCK],
  messages: [
    { role: "user", content: "Call get_stock_price for AAPL right now, without tool_search." },
  ],
});
console.log("ask-direct", direct.status, blocks(direct), JSON.stringify(direct.json.error ?? null));
// b) tool_choice 强制未加载的延迟 tool
const forced = await call({
  system: SYSTEM,
  tools: [SEARCH, WEATHER, STOCK],
  tool_choice: { type: "tool", name: "get_stock_price" },
  messages: [{ role: "user", content: "AAPL price?" }],
});
console.log(
  "tool_choice",
  forced.status,
  blocks(forced),
  JSON.stringify(forced.json.error ?? null),
);
// c) 历史里伪造一次对未加载延迟 tool 的调用
const forged = await call({
  system: SYSTEM,
  tools: [SEARCH, WEATHER, STOCK],
  messages: [
    { role: "user", content: "AAPL price?" },
    {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "toolu_forged0000000000000001",
          name: "get_stock_price",
          input: { ticker: "AAPL" },
        },
      ],
    },
    {
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "toolu_forged0000000000000001", content: "AAPL 190" },
      ],
    },
  ],
});
console.log(
  "forged-history",
  forged.status,
  blocks(forged),
  JSON.stringify(forged.json.error ?? null),
);
// d) tool_reference 指向 tools 里没有的名字
const unknownRef = await call({
  system: SYSTEM,
  tools: [SEARCH, WEATHER],
  messages: [
    ...USER,
    { role: "assistant", content: t1.json.content },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: searchUse.id,
          content: [{ type: "tool_reference", tool_name: "get_stock_price" }],
        },
      ],
    },
  ],
});
console.log(
  "unknown-ref",
  unknownRef.status,
  JSON.stringify(unknownRef.json.error ?? blocks(unknownRef)),
);
// e) 全部延迟
const allDeferred = await call({ system: SYSTEM, tools: [WEATHER, STOCK], messages: USER });
console.log(
  "all-deferred",
  allDeferred.status,
  JSON.stringify(allDeferred.json.error ?? blocks(allDeferred)),
);

console.log("== Q4 请求级自动缓存（顶层 cache_control）+ 延迟定义 ==");
// Sigla 不手打断点：顶层 cache_control 让 API 把断点放在最后一个可缓存块上，逐 step 往前滚。
const SYSTEM_PLAIN = [{ type: "text", text: SYSTEM[0].text }];
const auto1 = await call({
  cache_control: { type: "ephemeral" },
  system: SYSTEM_PLAIN,
  tools: [SEARCH, WEATHER, STOCK],
  messages: USER,
});
console.log("auto step1", auto1.status, usage(auto1), JSON.stringify(auto1.json.error ?? null));
const s1use = auto1.json.content?.find((b) => b.type === "tool_use");
const autoHistory = [
  ...USER,
  { role: "assistant", content: auto1.json.content },
  {
    role: "user",
    content: [
      {
        type: "tool_result",
        tool_use_id: s1use.id,
        content: [{ type: "tool_reference", tool_name: "get_weather" }],
      },
    ],
  },
];
// 下一 step：同时多加一个延迟定义（模拟授予变化），前缀照样命中
const EXTRA = { ...STOCK, name: "get_fx_rate", description: "Get an FX rate." };
const auto2 = await call({
  cache_control: { type: "ephemeral" },
  system: SYSTEM_PLAIN,
  tools: [SEARCH, WEATHER, STOCK, EXTRA],
  messages: autoHistory,
});
console.log("auto step2 (+deferred)", auto2.status, usage(auto2), blocks(auto2));
