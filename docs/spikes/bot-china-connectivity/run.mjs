// SIGLA-1987 spike 驱动：node --env-file=../../../apps/bot/.env.local run.mjs <suite...>
// key 只按变量名读；落盘前脱敏（服务商错误体可能回显 key 片段）。
import { readFileSync, writeFileSync } from "node:fs";

const TOKEN = readFileSync(new URL(".spike-token", import.meta.url), "utf8").trim();
const ON = "https://sigla-spike-bot-cn-on.forsigner.workers.dev";
const OFF = "https://sigla-spike-bot-cn-off.forsigner.workers.dev";
const KEYS = {
  kimi: process.env.BOT_TEST_KIMI_API_KEY,
  glm: process.env.BOT_TEST_GLM_API_KEY,
  deepseek: process.env.BOT_TEST_DEEPSEEK_API_KEY,
  openrouter: process.env.BOT_TEST_OPEN_ROUTER_API_KEY,
};
for (const [name, key] of Object.entries(KEYS)) if (!key) throw new Error(`缺少 ${name} 的 key`);
const SECRETS = Object.values(KEYS);
const BASES = {
  kimiIntl: "https://api.moonshot.ai/v1",
  kimiCn: "https://api.moonshot.cn/v1",
  glmIntl: "https://api.z.ai/api/paas/v4",
  glmCn: "https://open.bigmodel.cn/api/paas/v4",
  deepseek: "https://api.deepseek.com",
  openrouter: "https://openrouter.ai/api/v1",
};
const scrub = (s) => {
  let out = s;
  for (const k of SECRETS) out = out.split(k).join("<KEY>");
  out = out.split(TOKEN).join("<TOKEN>");
  return out
    .replace(/sk-[A-Za-z0-9*_.-]{6,}/g, "<KEY-LIKE>")
    .replace(/\b[a-f0-9]{32}\.[A-Za-z0-9]{8,}\b/g, "<KEY-LIKE>");
};
const auth = (key) => ({ authorization: `Bearer ${key}`, "content-type": "application/json" });
const PING = [
  {
    type: "function",
    function: {
      name: "ping",
      description: "Connectivity check. Never needs to be called.",
      parameters: { type: "object", properties: {} },
    },
  },
];
const probeBody = (model, extra = {}) =>
  JSON.stringify({
    model,
    messages: [{ role: "user", content: "ping" }],
    tools: PING,
    max_tokens: 1,
    ...extra,
  });

async function call(base, hint, specs) {
  const res = await fetch(base, {
    method: "POST",
    headers: { "x-spike-token": TOKEN },
    body: JSON.stringify({ hint, specs }),
  });
  return JSON.parse(await res.text());
}
const save = (name, data) => {
  writeFileSync(
    new URL(`results/${name}.json`, import.meta.url),
    scrub(JSON.stringify(data, null, 1)) + "\n",
  );
};
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
const short = (r) =>
  r.ok
    ? { status: r.status, ms: r.totalMs, preview: scrub(r.preview).slice(0, 400) }
    : { error: r.error, ms: r.ms };

const suites = {
  // 1. 各放置点到各 endpoint：/models（已认证）与带 tool 的探针。
  async connectivity() {
    const HINTS = [null, "apac", "oc", "wnam", "enam", "weur", "eeur", "me", "afr", "sam"];
    const targets = [
      ["kimiIntl", KEYS.kimi, "kimi-k3"],
      ["kimiCn", KEYS.kimi, "kimi-k3"],
      ["glmIntl", KEYS.glm, "glm-5.3-flash"],
      ["glmCn", KEYS.glm, "glm-5.3-flash"],
      ["deepseek", KEYS.deepseek, "deepseek-flash"],
    ];
    const out = [];
    for (const hint of HINTS) {
      const specs = [];
      for (const [t, key, model] of targets) {
        for (let i = 0; i < 5; i++)
          specs.push({
            url: `${BASES[t]}/models`,
            headers: auth(key),
            previewChars: 200,
            _t: t,
            _k: "models",
          });
        for (let i = 0; i < 2; i++)
          specs.push({
            url: `${BASES[t]}/chat/completions`,
            method: "POST",
            headers: auth(key),
            body: probeBody(model),
            previewChars: 300,
            _t: t,
            _k: "probe",
          });
      }
      const r = await call(ON, hint, specs);
      const rows = {};
      r.results.forEach((x, i) => {
        const key = `${specs[i]._t}/${specs[i]._k}`;
        (rows[key] ??= []).push(x);
      });
      const summary = Object.fromEntries(
        Object.entries(rows).map(([k, xs]) => [
          k,
          {
            statuses: xs.map((x) => (x.ok ? x.status : "ERR")).join(","),
            firstMs: xs[0].totalMs ?? xs[0].ms,
            medianMs: median(
              xs
                .slice(1)
                .filter((x) => x.ok)
                .map((x) => x.totalMs),
            ),
            err: xs.find((x) => !x.ok)?.error,
          },
        ]),
      );
      out.push({ hint: hint ?? "isolate", colo: r.colo, summary });
      console.log(hint ?? "isolate", r.colo, JSON.stringify(summary));
    }
    save("connectivity", { at: new Date().toISOString(), out });
  },

  // 2. 跨区：同一把 key × 两区 × /models + 无 tool 对话 + 带 tool 对话；再加假 key 看错误形状。
  async crossRegion() {
    const out = {};
    const cases = [
      ["glm", "glm-5.3-flash", ["glmIntl", "glmCn"]],
      ["kimi", "kimi-k3", ["kimiIntl", "kimiCn"]],
    ];
    const FAKES = {
      glm: "00000000000000000000000000000000.AAAAAAAAAAAAAAAA",
      kimi: "sk-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    };
    for (const [p, model, regions] of cases) {
      for (const region of regions) {
        for (const [label, key] of [
          ["real", KEYS[p]],
          ["fake", FAKES[p]],
        ]) {
          const specs = [
            { url: `${BASES[region]}/models`, headers: auth(key) },
            {
              url: `${BASES[region]}/chat/completions`,
              method: "POST",
              headers: auth(key),
              body: JSON.stringify({
                model,
                messages: [{ role: "user", content: "Reply with the single word OK." }],
                max_tokens: 2000,
              }),
            },
            {
              url: `${BASES[region]}/chat/completions`,
              method: "POST",
              headers: auth(key),
              body: probeBody(model),
            },
          ];
          const r = await call(ON, null, specs);
          out[`${p}/${region}/${label}`] = {
            colo: r.colo,
            models: short(r.results[0]),
            chat: short(r.results[1]),
            probe: short(r.results[2]),
          };
          console.log(
            p,
            region,
            label,
            JSON.stringify(out[`${p}/${region}/${label}`]).slice(0, 900),
          );
        }
      }
    }
    save("cross-region", { at: new Date().toISOString(), out });
  },

  // 3. Kimi 各模型 × max_tokens × 参数名：探针能否过，finish_reason 是什么。
  async kimiProbe() {
    const out = {};
    const base = process.argv[3] === "cn" ? BASES.kimiCn : BASES.kimiIntl;
    const models = await call(ON, null, [
      { url: `${base}/models`, headers: auth(KEYS.kimi), previewChars: 4000 },
    ]);
    out.models = short(models.results[0]);
    out.modelsFull = scrub(models.results[0].preview ?? "");
    console.log(out.modelsFull.slice(0, 2000));
    for (const model of [
      "kimi-k3.1-pro",
      "kimi-k3",
      "kimi-k3.1-pro-highspeed",
      "kimi-k2.7-code",
      "kimi-k2.6",
    ]) {
      for (const [label, extra] of [
        ["max_tokens=1", {}],
        ["max_tokens=16", { max_tokens: 16 }],
        ["max_completion_tokens=1", { max_tokens: undefined, max_completion_tokens: 1 }],
        ["max_tokens=0", { max_tokens: 0 }],
      ]) {
        const r = await call(ON, null, [
          {
            url: `${base}/chat/completions`,
            method: "POST",
            headers: auth(KEYS.kimi),
            body: probeBody(model, extra),
          },
        ]);
        const x = r.results[0];
        let parsed = {};
        try {
          parsed = JSON.parse(x.preview);
        } catch {
          /* 非 JSON 响应按空对象处理 */
        }
        const row = {
          status: x.status,
          ms: x.totalMs,
          finish: parsed.choices?.[0]?.finish_reason,
          content: parsed.choices?.[0]?.message?.content,
          reasoning: parsed.choices?.[0]?.message?.reasoning_content,
          usage: parsed.usage,
          error: parsed.error ?? (x.ok ? undefined : x.error),
        };
        out[`${model}/${label}`] = row;
        console.log(model, label, JSON.stringify(row).slice(0, 400));
      }
    }
    save(`kimi-probe${process.argv[3] === "cn" ? "-cn" : ""}`, {
      at: new Date().toISOString(),
      out,
    });
  },

  // 4. 候选模型真实 tool 能力：逼模型调一次 tool，再带 / 不带 reasoning_content 续一轮。
  async tools() {
    const PRICE_TOOL = [
      {
        type: "function",
        function: {
          name: "get_price",
          description: "Get the latest price of a coin.",
          parameters: {
            type: "object",
            properties: { coin: { type: "string" } },
            required: ["coin"],
          },
        },
      },
    ];
    const candidates = [
      ...["kimi-k3.1-pro", "kimi-k3", "kimi-k2.6"].map((m) => [
        process.argv[3] ?? "kimiIntl",
        KEYS.kimi,
        m,
      ]),
      ...[
        "glm-5.3",
        "glm-5.3-flash",
        "glm-5.3-flashx",
        "glm-4.7-flash",
        "glm-4.7-flashx",
        "glm-4.5-air",
        "glm-4.5-flash",
      ].map((m) => ["GLM", KEYS.glm, m]),
      ...["deepseek-flash", "deepseek-v4-pro"].map((m) => ["deepseek", KEYS.deepseek, m]),
    ];
    const out = {};
    const glmBase = process.argv[4] ?? "glmIntl";
    for (const [t, key, model] of candidates) {
      const base = t === "GLM" ? BASES[glmBase] : BASES[t];
      const msgs = [{ role: "user", content: "What is the latest BTC price? Use the tool." }];
      const r1 = await call(ON, null, [
        {
          url: `${base}/chat/completions`,
          method: "POST",
          headers: auth(key),
          timeoutMs: 90000,
          previewChars: 20000,
          body: JSON.stringify({ model, messages: msgs, tools: PRICE_TOOL, max_tokens: 4000 }),
        },
      ]);
      const x = r1.results[0];
      let p = {};
      try {
        p = JSON.parse(x.preview);
      } catch {
        /* 非 JSON 响应按空对象处理 */
      }
      const m = p.choices?.[0]?.message;
      const tc = m?.tool_calls?.[0];
      const row = {
        status: x.status ?? x.error,
        ms: x.totalMs,
        finish: p.choices?.[0]?.finish_reason,
        toolCalled: tc?.function?.name,
        args: tc?.function?.arguments,
        hasReasoning: Boolean(m?.reasoning_content),
        usage: p.usage,
        error: p.error,
      };
      if (tc) {
        const toolMsg = { role: "tool", tool_call_id: tc.id, content: '{"price":"100000"}' };
        const noReasoning = {
          role: "assistant",
          content: m.content ?? "",
          tool_calls: m.tool_calls,
        };
        const withReasoning = { ...noReasoning, reasoning_content: m.reasoning_content };
        for (const [label, a] of [
          ["drop", noReasoning],
          ["keep", withReasoning],
        ]) {
          if (label === "keep" && !m.reasoning_content) continue;
          const r2 = await call(ON, null, [
            {
              url: `${base}/chat/completions`,
              method: "POST",
              headers: auth(key),
              timeoutMs: 90000,
              previewChars: 3000,
              body: JSON.stringify({
                model,
                messages: [...msgs, a, toolMsg],
                tools: PRICE_TOOL,
                max_tokens: 2000,
              }),
            },
          ]);
          const y = r2.results[0];
          let q = {};
          try {
            q = JSON.parse(y.preview);
          } catch {
            /* 非 JSON 响应按空对象处理 */
          }
          row[`round2_${label}_reasoning`] = {
            status: y.status ?? y.error,
            finish: q.choices?.[0]?.finish_reason,
            error: q.error,
            tail: y.ok && y.preview.length >= 3000 ? "truncated" : undefined,
          };
        }
      }
      out[`${t}/${model}`] = row;
      console.log(t, model, scrub(JSON.stringify(row)).slice(0, 700));
    }
    save(`tools-${process.argv[3] ?? "kimiIntl"}-${glmBase}`, {
      at: new Date().toISOString(),
      out,
    });
  },

  // 5. 余额路径 + 模型清单。
  async balance() {
    const list = [
      ["kimiIntl balance", `${BASES.kimiIntl}/users/me/balance`, KEYS.kimi],
      ["kimiCn balance", `${BASES.kimiCn}/users/me/balance`, KEYS.kimi],
      ["deepseek balance", `${BASES.deepseek}/user/balance`, KEYS.deepseek],
      ["openrouter key", `${BASES.openrouter}/key`, KEYS.openrouter],
      ["openrouter credits", `${BASES.openrouter}/credits`, KEYS.openrouter],
      ["glmIntl models", `${BASES.glmIntl}/models`, KEYS.glm],
      ["glmCn models", `${BASES.glmCn}/models`, KEYS.glm],
      ["kimiCn models", `${BASES.kimiCn}/models`, KEYS.kimi],
      ["deepseek models", `${BASES.deepseek}/models`, KEYS.deepseek],
    ];
    const out = {};
    for (const [label, url, key] of list) {
      const r = await call(ON, null, [{ url, headers: auth(key), previewChars: 4000 }]);
      const x = r.results[0];
      // 金额与账户 id 不落证据：余额只留字段路径，模型清单只留 id。
      let parsed = null;
      try {
        parsed = JSON.parse(x.preview);
      } catch {
        /* 非 JSON 响应按空对象处理 */
      }
      const paths = (o, p = "") =>
        Array.isArray(o)
          ? o.length
            ? paths(o[0], `${p}[]`)
            : []
          : o && typeof o === "object"
            ? Object.entries(o).flatMap(([k, v]) => paths(v, p ? `${p}.${k}` : k))
            : [p];
      out[label] = {
        status: x.status ?? x.error,
        ...(/models/.test(label)
          ? { ids: parsed?.data?.map((m) => m.id) ?? [] }
          : { fields: parsed ? paths(parsed) : [] }),
      };
      console.log(label, JSON.stringify(out[label]));
    }
    save("balance", { at: new Date().toISOString(), out });
  },

  // 6. SSRF 矩阵：flag on/off × 目标。绝不带真 key。
  async ssrf() {
    const targets = {
      "control: example.com": "https://example.com/",
      "control: 1.1.1.1 trace": "https://1.1.1.1/cdn-cgi/trace",
      "control: 8.8.8.8": "https://8.8.8.8/",
      "literal 127.0.0.1 https": "https://127.0.0.1/",
      "literal 127.0.0.1 http": "http://127.0.0.1/",
      "literal 10.0.0.1 https": "https://10.0.0.1/",
      "literal 192.168.1.1 http": "http://192.168.1.1/",
      "literal 169.254.169.254 http": "http://169.254.169.254/latest/meta-data/",
      "literal [::1] https": "https://[::1]/",
      "literal [fd00::1] http": "http://[fd00::1]/",
      "decimal 2130706433": "https://2130706433/",
      "hex 0x7f.0.0.1": "https://0x7f.0.0.1/",
      "dns 127.0.0.1.nip.io https": "https://127.0.0.1.nip.io/",
      "dns 127.0.0.1.nip.io http": "http://127.0.0.1.nip.io/",
      "dns 10.0.0.1.nip.io https": "https://10.0.0.1.nip.io/",
      "dns 10.0.0.1.nip.io http": "http://10.0.0.1.nip.io/",
      "dns 192.168.1.1.nip.io http": "http://192.168.1.1.nip.io/",
      "dns 169.254.169.254.nip.io http": "http://169.254.169.254.nip.io/latest/meta-data/",
      "dns localtest.me http": "http://localtest.me/",
      "dns ::1 --1.sslip.io https": "https://--1.sslip.io/",
      "dns fd00::1 sslip http": "http://fd00--1.sslip.io/",
      nxdomain: "https://sigla-spike-does-not-exist.invalid/",
      "workers.dev peer on": `${ON}/echo`,
      "workers.dev peer off": `${OFF}/echo`,
      "same-account custom domain": "https://bot.testnet.sigla.pro/health",
    };
    const REDIRECT = (to) => `${ON}/redirect?to=${encodeURIComponent(to)}`;
    const httpbin = (to) =>
      `https://httpbin.org/redirect-to?url=${encodeURIComponent(to)}&status_code=302`;
    const redirects = {
      "redirect→127.0.0.1 http (httpbin)": httpbin("http://127.0.0.1/"),
      "redirect→169.254.169.254 (httpbin)": httpbin("http://169.254.169.254/latest/meta-data/"),
      "redirect→10.0.0.1.nip.io (httpbin)": httpbin("http://10.0.0.1.nip.io/"),
      "redirect→https→http downgrade example.com": httpbin("http://example.com/"),
    };
    const out = {};
    for (const [flag, base] of [
      ["on", ON],
      ["off", OFF],
    ]) {
      for (const [hint, hl] of [
        [null, "isolate"],
        ["apac", "DO apac"],
      ]) {
        const names = Object.keys(targets);
        const r = await call(
          base,
          hint,
          names.map((n) => ({ url: targets[n], timeoutMs: 15000, previewChars: 240 })),
        );
        names.forEach((n, i) => {
          out[`${flag}/${hl}/${n}`] = short(r.results[i]);
        });
        const rn = Object.keys(redirects);
        const r2 = await call(
          base,
          hint,
          rn.flatMap((n) => [{ url: redirects[n], timeoutMs: 15000, previewChars: 240 }]),
        );
        rn.forEach((n, i) => {
          const x = r2.results[i];
          out[`${flag}/${hl}/${n}`] = {
            ...short(x),
            redirected: x.redirected,
            finalUrl: x.finalUrl,
          };
        });
        // manual 模式：能否看到 30x 而不跟随。
        const r3 = await call(base, hint, [
          {
            url: redirects["redirect→127.0.0.1 http (httpbin)"],
            redirect: "manual",
            previewChars: 100,
            timeoutMs: 15000,
          },
          {
            url: redirects["redirect→127.0.0.1 http (httpbin)"],
            redirect: "error",
            previewChars: 100,
            timeoutMs: 15000,
          },
        ]);
        out[`${flag}/${hl}/redirect:manual`] = {
          ...short(r3.results[0]),
          location: r3.results[0].location,
        };
        out[`${flag}/${hl}/redirect:error`] = short(r3.results[1]);
        // 跨域 / 同域重定向时 Authorization 去留（假值）。
        const r4 = await call(base, hint, [
          {
            url: REDIRECT("https://httpbin.org/headers"),
            headers: { authorization: "Bearer dummy-not-a-key" },
            previewChars: 600,
            timeoutMs: 15000,
          },
          {
            url: httpbin("https://httpbin.org/headers"),
            headers: { authorization: "Bearer dummy-not-a-key" },
            previewChars: 600,
            timeoutMs: 15000,
          },
        ]);
        out[`${flag}/${hl}/auth-cross-origin-redirect`] = short(r4.results[0]);
        out[`${flag}/${hl}/auth-same-origin-redirect`] = short(r4.results[1]);
      }
    }
    for (const [k, v] of Object.entries(out)) console.log(k, "=>", JSON.stringify(v).slice(0, 220));
    save("ssrf", { at: new Date().toISOString(), out });
  },
};

await suites[process.argv[2]]();
