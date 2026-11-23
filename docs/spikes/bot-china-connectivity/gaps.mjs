// 补测（审查发现的缺口）：本机直连，不经 Worker，只验 endpoint 与模型能力，不代表 Worker 出站。
// GLM 中国区真实 tool 调用、白名单其余 id 的 1-token 探针、OpenRouter 目录 id 与标价。
import { writeFileSync } from "node:fs";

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
const out = { at: new Date().toISOString(), egress: "local machine" };
const save = () =>
  writeFileSync(
    new URL("results/gaps.json", import.meta.url),
    scrub(JSON.stringify(out, null, 1)) + "\n",
  );
async function chat(base, key, body) {
  const started = Date.now();
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  const q = JSON.parse(await res.text());
  return {
    status: res.status,
    ms: Date.now() - started,
    finish: q.choices?.[0]?.finish_reason,
    called: q.choices?.[0]?.message?.tool_calls?.[0]?.function?.name,
    error: q.error,
  };
}
const GLM_CN = "https://open.bigmodel.cn/api/paas/v4";
for (const model of ["glm-5.3", "glm-5.3-flash"]) {
  out[`glmCn/toolCall/${model}`] = await chat(GLM_CN, KEYS.glm, {
    model,
    messages: [{ role: "user", content: "Call the ping tool now." }],
    tools: PING,
    max_tokens: 1024,
  });
  save();
}
const OR = "https://openrouter.ai/api/v1";
const OR_IDS = [
  "anthropic/claude-sonnet-5.5",
  "anthropic/claude-haiku-5.5",
  "openai/gpt-6.1-sol",
  "google/gemini-3.8-flash",
  "deepseek/deepseek-v4.1-flash",
];
const PROBES = [
  ["https://api.z.ai/api/paas/v4", KEYS.glm, "glm-5.3"],
  [GLM_CN, KEYS.glm, "glm-5.3"],
  ["https://api.deepseek.com", KEYS.deepseek, "deepseek-v4-pro"],
  ...OR_IDS.map((m) => [OR, KEYS.openrouter, m]),
];
for (const [base, key, model] of PROBES) {
  out[`probe1/${new URL(base).host}/${model}`] = await chat(base, key, {
    model,
    messages: [{ role: "user", content: "ping" }],
    tools: PING,
    max_tokens: 1,
  });
  save();
}
const list = (await (await fetch(`${OR}/models`)).json()).data;
out.openrouterCatalog = OR_IDS.map((id) => {
  const m = list.find((x) => x.id === id);
  return m
    ? {
        id,
        listed: true,
        tools: m.supported_parameters.includes("tools"),
        promptPerMTok: Number(m.pricing.prompt) * 1e6,
        completionPerMTok: Number(m.pricing.completion) * 1e6,
      }
    : { id, listed: false };
});
save();
console.log(scrub(JSON.stringify(out, null, 1)));
