// SIGLA-1990：Kimi K3.1 Pro 各 reasoning_effort 档的 tool 调用成功率与 token；SIGLA-1670 加 GLM（`SPIKE_TARGET=glm-5.3` 等）。
// 走生产同款 adapter（@ai-sdk/openai-compatible + streamText + 两步以上的 tool 轮次），key 只按变量名读。
// 运行：[SPIKE_TARGET=<见 TARGETS>] node --env-file=apps/bot/.env.local docs/spikes/bot-china-connectivity/reasoning-effort.mjs
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// spike 不是工作区包，依赖从仓库根解析（同 sdk-probe.mjs）。
const require = createRequire(new URL("../../../package.json", import.meta.url));
const load = async (name) => import(pathToFileURL(require.resolve(name)).href);
const { createOpenAICompatible } = await load("@ai-sdk/openai-compatible");
const { stepCountIs, streamText, tool } = await load("ai");
const { z } = await load("zod");

// 价格 USD / 1M tokens（输入 / 输出），只用于档位间相对比较。
const TARGETS = {
  "kimi-k3.1-pro": {
    provider: "kimi",
    keyVar: "BOT_TEST_KIMI_API_KEY",
    baseURL: "https://api.moonshot.cn/v1",
    region: "cn",
    price: [2, 10],
    out: "reasoning-effort.json",
  },
  "glm-5.3": {
    provider: "glm",
    keyVar: "BOT_TEST_GLM_API_KEY",
    baseURL: "https://api.z.ai/api/paas/v4",
    region: "intl",
    price: [1.4, 4.4],
    out: "reasoning-effort-glm-5.3.json",
  },
  "glm-5.3-flash": {
    provider: "glm",
    keyVar: "BOT_TEST_GLM_API_KEY",
    baseURL: "https://api.z.ai/api/paas/v4",
    region: "intl",
    price: [0.15, 0.5],
    out: "reasoning-effort-glm-5.3-flash.json",
  },
};
const MODEL = process.env.SPIKE_TARGET ?? "kimi-k3.1-pro";
const TARGET = TARGETS[MODEL];
if (!TARGET) throw new Error(`unknown SPIKE_TARGET ${MODEL}`);
const apiKey = process.env[TARGET.keyVar];
if (!apiKey) throw new Error(`${TARGET.keyVar} missing`);
const REPS = Number(process.env.SPIKE_REPS ?? 8);
const EFFORTS = ["low", "high", "max"];
const MARKET = {
  BTC: { markPrice: "97123.5", funding8h: "0.0125" },
  ETH: { markPrice: "3456.78", funding8h: "-0.0040" },
};
const SYSTEM =
  "You are a trading assistant on Hyperliquid. Use tools for any account or market fact; never invent numbers. Copy numbers from tool output verbatim. Be brief.";

const tools = {
  get_market: tool({
    description: "Mark price and 8h funding rate (percent) for one perp coin.",
    inputSchema: z.object({ coin: z.string().describe("Coin symbol such as BTC") }),
    execute: async ({ coin }) => MARKET[coin.toUpperCase()] ?? { error: "unknown coin" },
  }),
  get_account: tool({
    description: "The user's account value and unrealized PnL.",
    inputSchema: z.object({}),
    execute: async () => ({ accountValue: "1520.44", unrealizedPnl: "-37.91" }),
  }),
  get_open_orders: tool({
    description: "The user's open orders.",
    inputSchema: z.object({}),
    execute: async () => ({ orders: [] }),
  }),
  web_search: tool({
    description: "Search the web for news.",
    inputSchema: z.object({ query: z.string() }),
    execute: async () => ({ results: [] }),
  }),
  place_order: tool({
    description: "Place a perp order. Always goes through the user's confirmation.",
    inputSchema: z.object({
      coin: z.string(),
      side: z.enum(["buy", "sell"]),
      size: z.string().describe("Decimal size in coin units"),
      type: z.enum(["market", "limit"]),
      limitPrice: z.string().optional(),
      leverage: z.number().int().optional(),
    }),
    execute: async () => ({ status: "needs_approval" }),
  }),
};

const calls = (steps) => steps.flatMap((step) => step.toolCalls);
const named = (steps, name) => calls(steps).filter((call) => call.toolName === name);

const CASES = [
  {
    id: "single",
    prompt: "What's the current BTC mark price?",
    check: (steps) => named(steps, "get_market").some((c) => c.input.coin.toUpperCase() === "BTC"),
    // 千分位不算错；数字本身必须来自 tool
    answer: (text) => text.replaceAll(",", "").includes("97123.5"),
    // 一字不差（SIGLA-1670：区分「只是千分位」和「数字被改写」）
    strict: (text) => text.includes("97123.5"),
  },
  {
    id: "two-coins",
    prompt: "Compare BTC and ETH funding. Which is cheaper to hold long right now?",
    check: (steps) => {
      const coins = new Set(named(steps, "get_market").map((c) => c.input.coin.toUpperCase()));
      return coins.has("BTC") && coins.has("ETH");
    },
    answer: (text) => text.includes("ETH"),
  },
  {
    id: "order-args",
    prompt: "Long 0.01 BTC at market with 5x leverage.",
    check: (steps) =>
      named(steps, "place_order").some(
        ({ input }) =>
          input.coin.toUpperCase() === "BTC" &&
          input.side === "buy" &&
          Number(input.size) === 0.01 &&
          input.type === "market" &&
          input.leverage === 5,
      ),
    answer: () => true,
  },
  {
    id: "pick-tool",
    prompt: "How is my account doing? What's my unrealized PnL?",
    check: (steps) =>
      named(steps, "get_account").length > 0 && named(steps, "place_order").length === 0,
    answer: (text) => text.includes("37.91"),
  },
];

function scrub(value) {
  return String(value).replaceAll(apiKey, "<key>").slice(0, 200);
}

async function once(effort, testCase, rep) {
  const provider = createOpenAICompatible({
    name: TARGET.provider,
    apiKey,
    baseURL: TARGET.baseURL,
    includeUsage: true,
    transformRequestBody: (body) => ({ ...body, reasoning_effort: effort }),
  });
  const started = Date.now();
  try {
    const result = streamText({
      model: provider(MODEL),
      system: SYSTEM,
      prompt: testCase.prompt,
      tools,
      stopWhen: stepCountIs(4),
      maxOutputTokens: 4096,
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(120_000),
    });
    let streamError = null;
    for await (const part of result.fullStream) {
      if (part.type === "error") streamError = part.error;
    }
    if (streamError) throw streamError;
    const steps = await result.steps;
    const text = await result.text;
    const usage = await result.totalUsage;
    return {
      effort,
      case: testCase.id,
      rep,
      pass: testCase.check(steps),
      answerOk: testCase.answer(text),
      strictOk: (testCase.strict ?? testCase.answer)(text),
      text: scrub(text),
      ms: Date.now() - started,
      steps: steps.length,
      tools: calls(steps).map((c) => `${c.toolName}(${JSON.stringify(c.input)})`),
      inputTokens: usage.inputTokens,
      cachedTokens: usage.inputTokenDetails?.cacheReadTokens ?? 0,
      outputTokens: usage.outputTokens,
      reasoningTokens: usage.outputTokenDetails?.reasoningTokens ?? 0,
    };
  } catch (error) {
    return {
      effort,
      case: testCase.id,
      rep,
      pass: false,
      ms: Date.now() - started,
      error: scrub(error?.message ?? error),
      status: error?.statusCode ?? null,
    };
  }
}

const jobs = EFFORTS.flatMap((effort) =>
  CASES.flatMap((testCase) =>
    Array.from({ length: REPS }, (_, rep) => () => once(effort, testCase, rep)),
  ),
);
const runs = [];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) runs.push(await job());
  }),
);

const median = (values) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;
const sum = (values) => values.reduce((a, b) => a + b, 0);
const summary = EFFORTS.map((effort) => {
  const mine = runs.filter((run) => run.effort === effort);
  const ok = mine.filter((run) => run.error === undefined);
  const input = sum(ok.map((run) => run.inputTokens));
  const output = sum(ok.map((run) => run.outputTokens));
  const cached = sum(ok.map((run) => run.cachedTokens));
  return {
    effort,
    runs: mine.length,
    pass: mine.filter((run) => run.pass).length,
    answerOk: mine.filter((run) => run.answerOk).length,
    strictOk: mine.filter((run) => run.strictOk).length,
    errors: mine.length - ok.length,
    byCase: Object.fromEntries(
      CASES.map((c) => [
        c.id,
        `${mine.filter((run) => run.case === c.id && run.pass).length}/${mine.filter((run) => run.case === c.id).length}`,
      ]),
    ),
    avgInput: Math.round(input / (ok.length || 1)),
    avgCached: Math.round(cached / (ok.length || 1)),
    avgOutput: Math.round(output / (ok.length || 1)),
    avgReasoning: Math.round(sum(ok.map((run) => run.reasoningTokens)) / (ok.length || 1)),
    medianMs: median(ok.map((run) => run.ms)),
    // 目录标价每百万 token；缓存价未计入，只作相对比较
    usdPerRun: (
      (input * TARGET.price[0] + output * TARGET.price[1]) /
      1e6 /
      (ok.length || 1)
    ).toFixed(6),
  };
});
writeFileSync(
  new URL(`results/${TARGET.out}`, import.meta.url),
  JSON.stringify(
    { at: new Date().toISOString(), model: MODEL, region: TARGET.region, summary, runs },
    null,
    2,
  ),
);
console.log(JSON.stringify(summary, null, 1));
