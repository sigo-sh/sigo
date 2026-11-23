// 先扫「不强制 tool_choice、要求调用」的验活形态，再测中国区真实流式。每条结果都落盘，中断不丢。
import { readFileSync, writeFileSync } from "node:fs";

const TOKEN = readFileSync(new URL(".spike-token", import.meta.url), "utf8").trim();
const ON = "https://sigla-spike-bot-cn-on.forsigner.workers.dev";
const KEYS = {
  kimi: process.env.BOT_TEST_KIMI_API_KEY,
  glm: process.env.BOT_TEST_GLM_API_KEY,
  deepseek: process.env.BOT_TEST_DEEPSEEK_API_KEY,
  openrouter: process.env.BOT_TEST_OPEN_ROUTER_API_KEY,
};
const auth = (k) => ({ authorization: `Bearer ${k}`, "content-type": "application/json" });
const call = async (hint, specs) =>
  (
    await fetch(ON, {
      method: "POST",
      headers: { "x-spike-token": TOKEN },
      body: JSON.stringify({ hint, specs }),
      signal: AbortSignal.timeout(150000),
    })
  ).json();
const out = { at: new Date().toISOString() };
const record = (k, v) => {
  out[k] = v;
  writeFileSync(
    new URL("results/stream.json", import.meta.url),
    JSON.stringify(out, null, 1) + "\n",
  );
  console.log(k, JSON.stringify(v));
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
const CANDS = [
  ["kimi", "https://api.moonshot.cn/v1", "kimi-k3"],
  ["kimi", "https://api.moonshot.cn/v1", "kimi-k3.1-pro"],
  ["glm", "https://api.z.ai/api/paas/v4", "glm-5.3"],
  ["glm", "https://api.z.ai/api/paas/v4", "glm-5.3-flash"],
  ["deepseek", "https://api.deepseek.com", "deepseek-flash"],
  ["deepseek", "https://api.deepseek.com", "deepseek-v4-pro"],
  ["openrouter", "https://openrouter.ai/api/v1", "deepseek/deepseek-v4.1-flash"],
  ["openrouter", "https://openrouter.ai/api/v1", "moonshotai/kimi-k3.1-pro"],
  ["openrouter", "https://openrouter.ai/api/v1", "z-ai/glm-5.3-flash"],
];
for (const [p, base, model] of CANDS) {
  try {
    const r = await call(
      null,
      [1, 2, 3].map(() => ({
        url: `${base}/chat/completions`,
        method: "POST",
        headers: auth(KEYS[p]),
        timeoutMs: 40000,
        previewChars: 6000,
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: "Call the ping tool now." }],
          tools: PING,
          max_tokens: 512,
        }),
      })),
    );
    record(
      `callProbe/${model}`,
      r.results.map((x) => {
        let q = {};
        try {
          q = JSON.parse(x.preview);
        } catch {
          /* 非 JSON 响应按空对象处理 */
        }
        return {
          status: x.status ?? x.error,
          ms: x.totalMs,
          finish: q.choices?.[0]?.finish_reason,
          called: q.choices?.[0]?.message?.tool_calls?.[0]?.function?.name,
          tokens: q.usage?.completion_tokens,
        };
      }),
    );
  } catch (e) {
    record(`callProbe/${model}`, { clientError: String(e) });
  }
}
const TARGETS = [
  ["kimi", "https://api.moonshot.cn/v1", "kimi-k3.1-pro"],
  ["glm", "https://open.bigmodel.cn/api/paas/v4", "glm-5.3-flash"],
  ["glm", "https://api.z.ai/api/paas/v4", "glm-5.3-flash"],
];
for (const hint of ["apac", "wnam", "weur"])
  for (const [p, base, model] of TARGETS) {
    try {
      const r = await call(hint, [
        {
          url: `${base}/chat/completions`,
          method: "POST",
          headers: auth(KEYS[p]),
          timeoutMs: 120000,
          previewChars: 0,
          body: JSON.stringify({
            model,
            messages: [
              { role: "user", content: "Write 150 words on how perpetual futures funding works." },
            ],
            stream: true,
            max_tokens: 800,
          }),
        },
      ]);
      const x = r.results[0];
      record(
        `stream/${hint}(${r.colo})/${new URL(base).host}/${model}`,
        x.ok
          ? { status: x.status, ttfbMs: x.ttfbMs, totalMs: x.totalMs }
          : { error: x.error, ms: x.ms },
      );
    } catch (e) {
      record(`stream/${hint}/${new URL(base).host}/${model}`, { clientError: String(e) });
    }
  }
console.log("DONE");
