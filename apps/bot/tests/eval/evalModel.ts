// eval 共用的被测模型解析、API key 读取与有界并发（botEval / strategyDsl / numberCopy，SIGLA-1876 从 botEval 抽出）。
// 另支持测试专用的 OpenCode Go（SIGLA-2336，大佬的套餐）：只许跑 DeepSeek V4.1 Flash。
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { LanguageModelV4 } from "@ai-sdk/provider";

import { PRESET_PROVIDERS } from "@sigla/agent-tooling";
import { createLanguageModel } from "@sigla/model-access/server";

const HERE = dirname(fileURLToPath(import.meta.url));

/** 被测服务商：目录里的预设服务商（产品的自定义端点没有固定地址，不进 eval；OpenCode Go 是下面单列的测试专用通道）。 */
export type EvalProvider = (typeof PRESET_PROVIDERS)[number];

/**
 * OpenCode Go（SIGLA-2336）：OpenAI Chat Completions 兼容，每个请求必须带稳定的会话 id（`x-opencode-session`）和自己的 UA，
 * 不带就回 `MissingSessionID`（https://opencode.ai/docs/console/go/ 「Where can I use it」）。大佬定只用 DeepSeek V4.1 Flash。
 * 上下文窗口取同一模型的在册条目（目录里只在 OpenRouter 下登记），`provider` / `modelId` 回的就是它。
 */
const OPENCODE_GO = {
  prefix: "opencode-go",
  baseUrl: "https://opencode.ai/inference/go/openai/v1",
  model: "deepseek-v4.1-flash",
  keyVar: "BOT_TEST_OPENCODE_GO_API_KEY",
  catalog: { provider: "openrouter", modelId: "deepseek/deepseek-v4.1-flash" },
} as const;

/** `opencode-go/<modelId>` 的 modelId；不是 OpenCode Go 返回 null，是但不是 V4.1 Flash 直接报错。 */
function openCodeGoModel(spec: string): string | null {
  if (!spec.startsWith(`${OPENCODE_GO.prefix}/`)) return null;
  const modelId = spec.slice(OPENCODE_GO.prefix.length + 1);
  if (modelId !== OPENCODE_GO.model) {
    throw new Error(`opencode-go only runs ${OPENCODE_GO.model}, got "${modelId}"`);
  }
  return modelId;
}

/** 被测模型 `provider/modelId`（provider 是第一段，OpenRouter 的 modelId 自带斜杠）。 */
export function splitEvalModel(spec: string): { provider: EvalProvider; modelId: string } {
  if (openCodeGoModel(spec) !== null) return OPENCODE_GO.catalog;
  const slash = spec.indexOf("/");
  const provider = PRESET_PROVIDERS.find((name) => name === spec.slice(0, slash));
  if (slash <= 0 || provider === undefined) {
    throw new Error(`BOT_EVAL_MODEL must be <provider>/<modelId>, got "${spec}"`);
  }
  return { provider, modelId: spec.slice(slash + 1) };
}

/** `apps/bot/.env.local` 里各服务商测试 key 的变量名（SIGLA-1670：逐家实测都按变量名读）。 */
const TEST_KEY_VARS: Readonly<Record<EvalProvider, string>> = {
  anthropic: "BOT_TEST_ANTHROPIC_API_KEY",
  openai: "BOT_TEST_OPENAI_API_KEY",
  openrouter: "BOT_TEST_OPEN_ROUTER_API_KEY",
  deepseek: "BOT_TEST_DEEPSEEK_API_KEY",
  kimi: "BOT_TEST_KIMI_API_KEY",
  glm: "BOT_TEST_GLM_API_KEY",
  opencode_go: "BOT_TEST_OPENCODE_GO_API_KEY",
};

/**
 * 真模型的 API key：`BOT_EVAL_API_KEY`；没给时按变量名从 `apps/bot/.env.local` 读该服务商的 `BOT_TEST_<PROVIDER>_API_KEY`。
 * key 只进 provider adapter，不打印、不落 cassette。
 */
export function evalApiKey(provider: EvalProvider): string {
  return testKey(TEST_KEY_VARS[provider]);
}

function testKey(name: string): string {
  const direct = process.env["BOT_EVAL_API_KEY"];
  if (direct !== undefined && direct !== "") return direct;
  const envFile = join(HERE, "..", "..", ".env.local");
  if (existsSync(envFile)) {
    for (const line of readFileSync(envFile, "utf8").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed.startsWith(`${name}=`)) continue;
      const value = trimmed
        .slice(name.length + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
      if (value !== "") return value;
    }
  }
  throw new Error(`live eval needs BOT_EVAL_API_KEY (or ${name} in apps/bot/.env.local)`);
}

/** 分区服务商的出站区域：`BOT_EVAL_REGION=intl|cn`；缺省 null = 目录第一个地址（国际区）。手上的 Kimi key 只在中国区可用。 */
export function evalRegion(): "intl" | "cn" | null {
  const raw = process.env["BOT_EVAL_REGION"];
  if (raw === undefined || raw === "") return null;
  if (raw === "intl" || raw === "cn") return raw;
  throw new Error(`BOT_EVAL_REGION must be intl | cn, got "${raw}"`);
}

/** 会话 id：按对话开头的消息（system + 第一条 user）派生，同一段对话的多轮共用一个；取不到就用固定值。 */
function sessionIdOf(body: BodyInit | null | undefined): string {
  let opening = "";
  if (typeof body === "string") {
    try {
      const parsed = JSON.parse(body) as { messages?: unknown };
      opening = Array.isArray(parsed.messages) ? JSON.stringify(parsed.messages.slice(0, 2)) : "";
    } catch {
      opening = "";
    }
  }
  return `sigla-eval-${createHash("sha256").update(opening).digest("hex").slice(0, 16)}`;
}

/** OpenCode Go 的出站：在请求头里补会话 id 与 UA，其余原样。 */
export function openCodeGoFetch(base: typeof fetch = fetch): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("x-opencode-session", sessionIdOf(init?.body));
    headers.set("user-agent", "sigla-eval/1.0");
    return base(input, { ...init, headers });
  };
}

/** 打真模型的被测模型实例：key 与区域按上面两条读，直连目录地址；OpenCode Go 走它自己的地址与请求头。 */
export function liveEvalModel(spec: string): {
  provider: EvalProvider;
  modelId: string;
  model: LanguageModelV4;
} {
  const openCodeModel = openCodeGoModel(spec);
  if (openCodeModel !== null) {
    return {
      ...OPENCODE_GO.catalog,
      model: createLanguageModel({
        provider: "custom",
        baseUrl: OPENCODE_GO.baseUrl,
        apiKey: testKey(OPENCODE_GO.keyVar),
        modelId: openCodeModel,
        // 走全局 fetch 现取（测试可替换）
        transport: { fetch: openCodeGoFetch((input, init) => fetch(input, init)) },
      }),
    };
  }
  const { provider, modelId } = splitEvalModel(spec);
  return {
    provider,
    modelId,
    model: createLanguageModel({
      provider,
      region: evalRegion(),
      apiKey: evalApiKey(provider),
      modelId,
      transport: {},
    }),
  };
}

/** 有界并发跑一组任务，保持输入顺序。 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await task(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
