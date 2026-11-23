// GLM 两区响应差异 / coding 端点、强制 tool 的验活形态、OpenRouter 无 tool 模型、端口。
import { readFileSync, writeFileSync } from "node:fs";

const TOKEN = readFileSync(new URL(".spike-token", import.meta.url), "utf8").trim();
const ON = "https://sigla-spike-bot-cn-on.forsigner.workers.dev";
const KEYS = {
  kimi: process.env.BOT_TEST_KIMI_API_KEY,
  glm: process.env.BOT_TEST_GLM_API_KEY,
  deepseek: process.env.BOT_TEST_DEEPSEEK_API_KEY,
  openrouter: process.env.BOT_TEST_OPEN_ROUTER_API_KEY,
};
for (const [name, key] of Object.entries(KEYS)) if (!key) throw new Error(`缺少 ${name} 的 key`);
const SECRETS = Object.values(KEYS);
const scrub = (s) => {
  let o = s;
  for (const k of SECRETS) o = o.split(k).join("<KEY>");
  return o.replace(/sk-[A-Za-z0-9*_.-]{6,}/g, "<KEY-LIKE>");
};
const call = async (specs) =>
  (
    await fetch(ON, {
      method: "POST",
      headers: { "x-spike-token": TOKEN },
      body: JSON.stringify({ specs }),
    })
  ).json();
const auth = (k) => ({ authorization: `Bearer ${k}`, "content-type": "application/json" });
const PING = [
  {
    type: "function",
    function: {
      name: "ping",
      description: "Connectivity check.",
      parameters: { type: "object", properties: {} },
    },
  },
];
const out = { at: new Date().toISOString() };
const log = (k, v) => {
  out[k] = v;
  console.log(k, scrub(JSON.stringify(v)).slice(0, 500));
};
const pick = (x) => {
  let p = {};
  try {
    p = JSON.parse(x.preview);
  } catch {
    /* 非 JSON 响应按空对象处理 */
  }
  return {
    status: x.status ?? x.error,
    ms: x.totalMs,
    id: p.id,
    model: p.model,
    finish: p.choices?.[0]?.finish_reason,
    tool: p.choices?.[0]?.message?.tool_calls?.[0]?.function?.name,
    hasContent: Boolean(p.choices?.[0]?.message?.content),
    usage: p.usage && { c: p.usage.completion_tokens, p: p.usage.prompt_tokens },
    error: p.error ?? (p.choices ? undefined : x.preview?.slice(0, 200)),
  };
};

// GLM：同一请求两区的响应形状；coding 端点拿标准 key 的表现；非 paas 路径
for (const [label, base] of [
  ["intl", "https://api.z.ai/api/paas/v4"],
  ["cn", "https://open.bigmodel.cn/api/paas/v4"],
  ["intl-coding", "https://api.z.ai/api/coding/paas/v4"],
  ["cn-coding", "https://open.bigmodel.cn/api/coding/paas/v4"],
]) {
  const r = await call([
    {
      url: `${base}/chat/completions`,
      method: "POST",
      headers: auth(KEYS.glm),
      previewChars: 3000,
      body: JSON.stringify({
        model: "glm-5.3-flash",
        messages: [{ role: "user", content: "ping" }],
        tools: PING,
        max_tokens: 1,
      }),
    },
  ]);
  log(`glm/${label}/probe`, pick(r.results[0]));
}
// 强制 tool：required 与具名；足够额度，看 tool_calls 是否真回来。
const FORCE = { required: "required", named: { type: "function", function: { name: "ping" } } };
const models = [
  ["kimi", "https://api.moonshot.cn/v1", "kimi-k3"],
  ["kimi", "https://api.moonshot.cn/v1", "kimi-k3.1-pro"],
  ["glm", "https://api.z.ai/api/paas/v4", "glm-5.3-flash"],
  ["deepseek", "https://api.deepseek.com", "deepseek-flash"],
  ["openrouter", "https://openrouter.ai/api/v1", "deepseek/deepseek-v4-flash"],
];
for (const [p, base, model] of models)
  for (const [fl, tc] of Object.entries(FORCE))
    for (const mt of [1, 16, 512]) {
      const r = await call([
        {
          url: `${base}/chat/completions`,
          method: "POST",
          headers: auth(KEYS[p]),
          previewChars: 8000,
          timeoutMs: 60000,
          body: JSON.stringify({
            model,
            messages: [{ role: "user", content: "ping" }],
            tools: PING,
            tool_choice: tc,
            max_tokens: mt,
          }),
        },
      ]);
      log(`force/${p}/${model}/${fl}/max=${mt}`, pick(r.results[0]));
    }
// OpenRouter 不带 tool 能力的模型，带 tools 的回应。
const list = await (await fetch("https://openrouter.ai/api/v1/models")).json();
const noTool = list.data
  .filter(
    (m) =>
      !m.supported_parameters?.includes("tools") &&
      m.architecture?.output_modalities?.includes("text") &&
      Number(m.pricing?.prompt) < 0.000001,
  )
  .map((m) => m.id);
const toolCheap = list.data
  .filter(
    (m) =>
      m.supported_parameters?.includes("tools") && /deepseek|moonshot|kimi|glm|z-ai/.test(m.id),
  )
  .map((m) => m.id);
log("openrouter/noToolSample", noTool.slice(0, 8));
log("openrouter/toolSample", toolCheap.slice(0, 30));
const nt = noTool[0];
if (nt) {
  const r = await call([
    {
      url: "https://openrouter.ai/api/v1/chat/completions",
      method: "POST",
      headers: auth(KEYS.openrouter),
      body: JSON.stringify({
        model: nt,
        messages: [{ role: "user", content: "ping" }],
        tools: PING,
        max_tokens: 1,
      }),
    },
  ]);
  log(`openrouter/noTool/${nt}`, pick(r.results[0]));
}
// GLM 也可能有无 tool 模型：无。Kimi / GLM 错误形状：不存在的模型。
for (const [p, base, m] of [
  ["kimi", "https://api.moonshot.cn/v1", "no-such-model"],
  ["glm", "https://api.z.ai/api/paas/v4", "no-such-model"],
  ["deepseek", "https://api.deepseek.com", "no-such-model"],
]) {
  const r = await call([
    {
      url: `${base}/chat/completions`,
      method: "POST",
      headers: auth(KEYS[p]),
      body: JSON.stringify({
        model: m,
        messages: [{ role: "user", content: "ping" }],
        tools: PING,
        max_tokens: 1,
      }),
    },
  ]);
  log(`badmodel/${p}`, pick(r.results[0]));
}
// 自定义端口
const r = await call([
  { url: "https://portquiz.net:8443/", timeoutMs: 15000, previewChars: 120 },
  { url: "http://portquiz.net:8080/", timeoutMs: 15000, previewChars: 120 },
  { url: "https://example.com:8443/", timeoutMs: 8000, previewChars: 120 },
]);
log(
  "port",
  r.results.map((x) => ({
    status: x.status ?? x.error,
    finalUrl: x.finalUrl,
    preview: x.preview?.slice(0, 80),
  })),
);
writeFileSync(
  new URL("results/extra.json", import.meta.url),
  scrub(JSON.stringify(out, null, 1)) + "\n",
);
