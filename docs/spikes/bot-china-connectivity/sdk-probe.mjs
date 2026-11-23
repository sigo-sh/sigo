// AI SDK 层——probeModel 同款调用（tools + maxOutputTokens: 1）在思考模型上是否抛错。
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(new URL("../../../package.json", import.meta.url));
const load = async (n) => import(pathToFileURL(require.resolve(n)).href);
const { generateText, tool } = await load("ai");
const { z } = await load("zod");
const compat = (await load("@ai-sdk/openai-compatible")).createOpenAICompatible;
// SIGLA-1990 接入后重跑：覆盖目录白名单与两区；Kimi 带上生产档位 low。
const CASES = [
  ["kimi-k3.1-pro", "https://api.moonshot.cn/v1", process.env.BOT_TEST_KIMI_API_KEY],
  ["glm-5.3", "https://api.z.ai/api/paas/v4", process.env.BOT_TEST_GLM_API_KEY],
  ["glm-5.3-flash", "https://api.z.ai/api/paas/v4", process.env.BOT_TEST_GLM_API_KEY],
  ["glm-5.3", "https://open.bigmodel.cn/api/paas/v4", process.env.BOT_TEST_GLM_API_KEY],
  ["glm-5.3-flash", "https://open.bigmodel.cn/api/paas/v4", process.env.BOT_TEST_GLM_API_KEY],
];
for (const [modelId, baseURL, apiKey] of CASES) {
  const adapters = [
    [
      "openai-compatible",
      compat({
        name: "probe",
        apiKey,
        baseURL,
        includeUsage: true,
        ...(modelId.startsWith("kimi")
          ? { transformRequestBody: (body) => ({ ...body, reasoning_effort: "low" }) }
          : {}),
      })(modelId),
    ],
  ];
  for (const [name, model] of adapters) {
    try {
      const r = await generateText({
        model,
        prompt: "ping",
        tools: {
          ping: tool({
            description: "Connectivity check. Never needs to be called.",
            inputSchema: z.object({}),
          }),
        },
        maxOutputTokens: 1,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(30000),
      });
      console.log(
        modelId,
        new URL(baseURL).host,
        name,
        "OK finish=",
        r.finishReason,
        "text=",
        JSON.stringify(r.text),
        "outTokens=",
        r.usage.outputTokens,
      );
    } catch (e) {
      console.log(
        modelId,
        new URL(baseURL).host,
        name,
        "THROW",
        e.name,
        e.statusCode ?? "",
        String(e.message).slice(0, 120),
      );
    }
  }
}
