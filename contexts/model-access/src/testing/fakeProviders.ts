import type { ModelProvider } from "@sigla/agent-tooling";

import { providerCatalog } from "../domain/value-objects/model/modelCatalog";
import { fakeSummaryResponse, fakeSummaryScenario } from "./long-thread/fakeSummary";
import { fakePromptTokens } from "./long-thread/requestMeasure";
import { awaitFakeGate, handleProbeRequest, recordProbedRequest } from "./long-thread/requestProbe";

/**
 * 用户消息前的「发送日期戳」形状（核心 `SENT_DATE_STAMP_PATTERN`；model-access 不依赖核心，这里自持一份，bot 侧 `fakeProviderContract.test.ts` 对拍）。
 * 替身据此把戳从「用户原话」里剥掉。
 */
export const SENT_DATE_STAMP_PATTERN = /^\[\d{4}-\d{2}-\d{2} UTC\]\n?/;

// 各家 provider 的 HTTP 替身（SIGLA-1655 AC：测试里不打真网）。按 key 里的场景词决定回什么：
//   sk-…-ok-…        → 200（验活通过；余额端点回固定余额）
//   sk-…-invalid-…   → 401
//   sk-…-credit-…    → 各家「余额耗尽」的原生形状（OpenAI 429 + credit_balance_exhausted、Anthropic 400
//                      spend limit、DeepSeek / OpenRouter 402）
//   sk-…-ratelimit-… → 429
//   sk-…-down-…      → 503
//   sk-…-cnonly-…    → 国际区 401、中国区 200（分区的 key，只对 Kimi / GLM 有意义）
//   sk-…-codingplan-… → GLM 429 `code: 1315`
//   sk-…-iplocked-…  → Kimi 403 `permission_denied_error`
//   sk-…-limited-…   → 这家的目录默认模型回 404，别的模型照常
//   sk-…-redirect-…  → 302 到另一个地址（自定义端点出站不跟随，SIGLA-1996）
//   sk-…-blocked-…   → 530 `error code: 1016`（Workers 平台拒连解析到内网的域名，SIGLA-1987 §4）
//   sk-…-nomodels-…  → 自定义端点没有 `GET /models`（404），模型调用照常
// 自定义端点（`FAKE_CUSTOM_ENDPOINT_HOSTS`，provider `custom`）照 OpenAI Chat Completions：`GET /models` 列出 `FAKE_CUSTOM_MODELS`；验活
// （prompt 要求调 ping）回 tool_calls，但模型 `FAKE_CUSTOM_NO_TOOL_MODEL` 只回文字（不支持 tool）。
// 响应体按各家官方文档的形状造，走真 AI SDK provider 解析。
//
// 流式（`stream: true`，SIGLA-1656 聊天）造 Chat Completions 形状的几家（DeepSeek / OpenRouter / Kimi / GLM）与 Anthropic Messages
//（SIGLA-2389，只支持 `[tools]` / `[tool:…]` / 回声，见 `anthropicStreamResponse`），回声最后一条
// 用户消息。Kimi 的 tool 轮次带 `reasoning_content`，并按文档要求回传：之后的请求里带 tool_calls 的 assistant 消息缺它就回 400
//（https://platform.kimi.ai/docs/guide/use-reasoning-effort）；消息里的标记控制节奏：
//   [slow] → 逐词慢吐（取消 / 切后台续流用）
//   [hang] → 吐出前半句后挂住不结束（驱逐恢复用）；之后带着已流出的半句再来一次（续写）→ 补完并结束
//   [gate:KEY] → 吐出第一个词后停住，等测试 `releaseFakeGate(KEY)` 放行再吐完（断言「回答流到一半」的那一刻，不靠 [slow] 的墙钟窗口）
//   [tool:NAME*N@{json}] → 研究 tool 脚本（SIGLA-1657）：本轮用户消息之后已有的 tool 结果不足 N 条时，再调一次
//                   NAME（入参 = `@` 后的 JSON，省略为 `{}`）；够了就作答「Done after K tool results; last: <最后一条 tool 结果前 120 字>」——
//                   测试据此断言模型收到了什么（如第 13 次的预算提示）。N 省略 = 1。
//                   同一条消息里可写多个 `[tool:…]`，按出现顺序依次调（每个各自 *N），全部调完才作答（SIGLA-1659：
//                   先 web_search 再 fetch_url）。
//   [tool-forever:NAME] → 无视任何结果一直调 NAME（tool 预算 + 步数耗尽用）。
//                   请求带 `tool_choice: "none"` 时以上两种都不再调 tool，直接按「Done after K tool results…」作答（同真 provider）。
//   [narrate] → 与 `[tool:…]` 同用：每次调 tool 前先吐一段文字（{@link FAKE_NARRATION}），造「Run 中途停下时已流出的回答」。
//   [system] → 作答「System: <system prompt 全文>」（画像注入断言用，SIGLA-1658）。
//   [tools]  → 作答「Tools: <本次请求提供给模型的 tool 名，逗号分隔>」（routine 来源不挂 propose 类 tool 用）。
//   [schema:NAME] → 作答「Schema: <该 tool 的入参 JSON Schema>」（没提供该 tool 答 `none`，SIGLA-2393 `connection` 枚举用）。
//   [empty] → 200 流里只有 role 帧与 `finish_reason: stop`，没有任何内容就收尾（SIGLA-2086：DeepSeek 高负载时只回
//                   keep-alive 注释、到点关连接，SDK 照常以空内容收尾）。
//   [stream-error] → 200 流开头（任何内容前）回一帧 Chat Completions 的错误体（SIGLA-2086：流中途 500），之后关流。
//   [fail:invalid] → 这次调用回 401，错误体像真 provider 一样回显整把 key（SIGLA-1665：日志 / 指标脱敏到错误码的用例）。
//   [down:MODEL] / [gone:MODEL] → 请求的模型是 MODEL 时回 503（上游错误，SDK 会先退避重试）/ 404（模型不可用）；别的模型照常
//                   作答——托管故障切换用（SIGLA-1950）。
//   [badgateway:MODEL] → 请求的模型是 MODEL 时回 nginx 形状的 502（托管 OpenCode Go 中转挂了，ADR-0312 §4）。
//   [reject:STATUS:MODEL] → 请求的模型是 MODEL 时回这家原生的 401 / 402 / 429 错误体（只认这三个状态；托管 Go 额度用完 / key 失效，SIG-39）。
//   [unreachable:MODEL] → 请求的模型是 MODEL 时出站 fetch 直接抛错（连不上中转，SIG-39）。
//   [cutoff:MODEL] → 请求的模型是 MODEL 时流先吐出一个词，再回一帧错误体后关流（吐出内容后上游出错，SIG-39）。
//   [overflow] → 这次调用回各家原生的上下文溢出错误体（SIGLA-2006；DeepSeek 用 2026-11-06 实测的 400 体，code 与普通 400 同为
//                   `invalid_request_error`），状态码不论，`classifyProviderError` 按错误体判 `context_overflow`。
//   [summary:SCENARIO] → 不带 tools 的请求回一份摘要（ok / empty / garbage / lie-revoke / untrusted / truncated，SIGLA-2004，
//                   见 `long-thread/fakeSummary.ts`）；带 tools 的主调用无视它。
//   [probe:ID] → 这次请求的度量按 ID 记进探针日志（`long-thread/requestProbe.ts`），测试经 `fake-probe.test` 读回。
//   提案脚本：`[tool:save_profile_entry@{…}]` 的那次调用被审批挂起；确认 / 拒绝后的续跑里，最后一条是 tool 结果、
//   最后一条用户消息仍是这条脚本，照上面的计数规则作答（「Done after 1 tool results; last: …」）。
// 末尾的 usage 帧带 token 数（OpenRouter 另带 cost），供用量中间件断言。`prompt_tokens` = 请求体（消息正文 + tool 调用 +
// tool 定义）的 CJK 估算 × 1.16（SIGLA-2004，ADR-0242「验收」），随请求体变化，不回固定值。

export type FakeScenario =
  | "ok"
  | "invalid"
  | "credit"
  | "ratelimit"
  | "down"
  | "cnonly"
  | "codingplan"
  | "iplocked"
  /** key 本身有效，但无权用这家的目录默认模型（404，别的模型照常）：造「换 key 后当前模型不可用」。 */
  | "limited"
  | "redirect"
  | "blocked"
  | "nomodels";

/** 替身认得的自定义端点 Host：两个，造「端点可以有多个」。 */
export const FAKE_CUSTOM_ENDPOINT_HOSTS = ["llm.fake-endpoint.dev", "api.fake-router.dev"] as const;
/** 自定义端点 `GET /models` 列出的模型。 */
export const FAKE_CUSTOM_MODELS = ["fake-chat", "fake-mini", "fake-notool"] as const;
/** 只回文字、从不调 tool 的模型：验活判「不支持工具调用」。 */
export const FAKE_CUSTOM_NO_TOOL_MODEL = "fake-notool";

export interface FakeProviderRequest {
  readonly provider: ModelProvider;
  readonly host: string;
  readonly method: string;
  readonly path: string;
  readonly body: Record<string, unknown> | null;
  /** 请求头（键小写）：验 `User-Agent`、`x-opencode-session` 这类出站头。 */
  readonly headers: Readonly<Record<string, string>>;
}

export interface FakeProviders {
  readonly fetch: typeof fetch;
  readonly requests: readonly FakeProviderRequest[];
}

const HOSTS: Readonly<Record<string, ModelProvider>> = {
  "api.anthropic.com": "anthropic",
  "api.openai.com": "openai",
  "api.deepseek.com": "deepseek",
  "openrouter.ai": "openrouter",
  "api.moonshot.ai": "kimi",
  "api.moonshot.cn": "kimi",
  "api.z.ai": "glm",
  "open.bigmodel.cn": "glm",
  "opencode.ai": "opencode_go",
  // 托管 OpenCode Go 的平台中转替身（ADR-0312 §7）：集成测把 `HOSTED_OPENCODE_GO_BASE_URL` 指到这里
  "opencode-relay.fake.test": "opencode_go",
  "llm.fake-endpoint.dev": "custom",
  "api.fake-router.dev": "custom",
};

/** 托管 OpenCode Go 中转的替身地址（同真中转的路径形状 `/inference/go/v1`）：集成测给 `HOSTED_OPENCODE_GO_BASE_URL`。 */
export const FAKE_HOSTED_OPENCODE_GO_BASE_URL = "https://opencode-relay.fake.test/inference/go/v1";

/** 分区服务商的中国区 Host。 */
const CN_HOSTS: ReadonlySet<string> = new Set(["api.moonshot.cn", "open.bigmodel.cn"]);

/** 造一把替身认得的 key：`fakeApiKey("openai", "credit")` → `sk-proj-credit-…`。 */
export function fakeApiKey(
  provider: ModelProvider,
  scenario: FakeScenario,
  last4 = "wxyz",
): string {
  const prefix = {
    anthropic: "sk-ant-api03",
    openai: "sk-proj",
    deepseek: "sk",
    openrouter: "sk-or-v1",
    kimi: "sk-kimi",
    glm: "glm",
    opencode_go: "oc-go",
    custom: "sk-custom",
  };
  return `${prefix[provider]}-${scenario}-0123456789abcdef${last4}`;
}

export function fakeProviderHost(provider: Exclude<ModelProvider, "custom">): string {
  const host = Object.entries(HOSTS).find(([, value]) => value === provider)?.[0];
  if (host === undefined) throw new Error(`no fake host for ${provider}`);
  return host;
}

/** 按 Host 头 + 路径分发的替身 handler（`createFakeProviders` 与 workerd 里的替身 Worker 共用）。 */
export async function handleFakeProviderRequest(
  request: Request,
  record?: (entry: FakeProviderRequest) => void,
): Promise<Response> {
  const probe = handleProbeRequest(request);
  if (probe !== null) return probe;
  const url = new URL(request.url);
  const provider = HOSTS[url.hostname];
  if (provider === undefined) return new Response("unknown host", { status: 599 });
  const text = request.method === "GET" ? "" : await request.text();
  const body = text === "" ? null : (JSON.parse(text) as Record<string, unknown>);
  record?.({
    provider,
    host: url.hostname,
    method: request.method,
    path: url.pathname,
    body,
    headers: Object.fromEntries(request.headers.entries()),
  });
  recordProbedRequest(provider, url, request.headers, body, text);

  const key =
    request.headers.get("x-api-key") ??
    /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ??
    "";
  const scenario =
    /-(ok|invalid|credit|ratelimit|down|cnonly|codingplan|iplocked|limited|redirect|blocked|nomodels)-/.exec(
      key,
    )?.[1] as FakeScenario | undefined;
  if (scenario === undefined) return json(401, errorBody(provider, "invalid"));
  // OpenCode Go：缺 `x-opencode-session` 一律 400（docs/spikes/bot-opencode-go/FINDINGS.md §3），与 key 无关
  if (provider === "opencode_go" && !request.headers.has("x-opencode-session"))
    return json(400, {
      type: "error",
      error: { type: "MissingSessionID", message: "missing session" },
    });
  if (scenario === "redirect")
    return new Response(null, { status: 302, headers: { location: "http://evil.example.com/" } });
  if (scenario === "blocked") return new Response("error code: 1016", { status: 530 });
  if (scenario === "cnonly" && !CN_HOSTS.has(url.hostname))
    return json(401, errorBody(provider, "invalid"));
  if (
    scenario !== "ok" &&
    scenario !== "cnonly" &&
    scenario !== "limited" &&
    scenario !== "nomodels"
  )
    return json(errorStatus(provider, scenario), errorBody(provider, scenario));

  if (provider === "custom" && request.method === "GET" && url.pathname.endsWith("/models")) {
    if (scenario === "nomodels") return json(404, { error: { message: "not found" } });
    return json(200, {
      object: "list",
      data: FAKE_CUSTOM_MODELS.map((id) => ({ id, object: "model", owned_by: "fake" })),
    });
  }

  if (url.pathname.endsWith("/key"))
    return json(200, { data: { limit: 10, limit_remaining: 7.5, usage: 2.5 } });
  if (url.pathname.endsWith("/users/me/balance"))
    return json(200, {
      code: 0,
      data: { available_balance: 49.58, voucher_balance: 46.58, cash_balance: 3.0 },
      status: true,
    });
  if (url.pathname.endsWith("/user/balance"))
    return json(200, {
      is_available: true,
      balance_infos: [
        {
          currency: "USD",
          total_balance: "12.34",
          granted_balance: "0.00",
          topped_up_balance: "12.34",
        },
      ],
    });
  const model = typeof body?.["model"] === "string" ? body["model"] : "unknown";
  if (
    scenario === "limited" &&
    provider !== "custom" &&
    model === providerCatalog(provider).defaultChatModel
  ) {
    return json(404, { error: { message: `model ${model} does not exist`, code: 404 } });
  }
  if (text.includes("[fail:invalid]")) {
    return json(401, {
      error: { message: `Incorrect API key provided: ${key}`, code: "invalid_api_key" },
    });
  }
  // OpenCode Go 额度用完：真实形态未实测（ADR-0287 §9），替身按 429 回
  if (text.includes("[fail:planlimit]"))
    return json(429, errorBody(provider, "ratelimit"), { "x-opencode-log-id": "fake-log-id" });
  if (text.includes("[overflow]")) return json(400, overflowBody(provider));
  const outage = /\[(down|gone|badgateway|unreachable|cutoff|reject:(?:401|402|429)):([\w.-]+)\]/g;
  for (const [, kind, target] of text.matchAll(outage)) {
    if (target !== model) continue;
    if (kind === "badgateway") return badGateway();
    if (kind === "unreachable") throw new TypeError("Network connection lost.");
    if (kind === "cutoff") return cutoffStream(model);
    const rejected = REJECT_SCENARIOS[kind?.replace(/^reject:/, "") ?? ""];
    if (rejected !== undefined)
      return json(errorStatus(provider, rejected), errorBody(provider, rejected));
    return kind === "down"
      ? json(503, errorBody(provider, "down"))
      : json(404, { error: { message: `model ${model} does not exist`, code: 404 } });
  }
  const summary = fakeSummaryScenario(body, text);
  if (summary !== null && body !== null) return fakeSummaryResponse(provider, model, body, summary);
  if (body?.["stream"] === true) return streamResponse(provider, model, body);
  if (provider === "custom") return json(200, customProbeBody(model, text));
  return json(200, successBody(provider, model));
}

/** OpenCode Go 替身每次调用的 `usage.opencode.allowance`（美元）。 */
export const FAKE_GO_ALLOWANCE = 0.004;

/** 流式回声里每个词之间的间隔。 */
export const FAKE_STREAM_SLOW_DELAY_MS = 150;

type ChatMessage = { readonly role?: unknown; readonly content?: unknown };

function messageText(message: ChatMessage | undefined): string {
  const content = message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part: unknown) =>
        typeof part === "object" && part !== null && "text" in part ? String(part.text) : "",
      )
      .join("");
  }
  return "";
}

function streamResponse(
  provider: ModelProvider,
  model: string,
  body: Record<string, unknown>,
): Response {
  if (provider === "anthropic") return anthropicStreamResponse(model, body);
  if (provider === "openai") {
    return json(501, { error: { message: `streaming not faked for ${provider}` } });
  }
  const messages = (Array.isArray(body["messages"]) ? body["messages"] : []) as ChatMessage[];
  if (provider === "kimi" && messages.some(dropsKimiReasoning)) {
    return json(400, {
      error: { type: "invalid_request_error", message: "reasoning_content is missing" },
    });
  }
  const last = messages.at(-1);
  const lastUser = [...messages].reverse().find((message) => message.role === "user");
  // 投影给 user 消息挂的发送日期戳（SIGLA-2020）不算用户原话：回声与脚本解析都按原话
  const prompt = messageText(lastUser).replace(SENT_DATE_STAMP_PATTERN, "");
  if (prompt.includes("[empty]") || prompt.includes("[stream-error]")) {
    return brokenStream(model, prompt.includes("[empty]") ? "empty" : "error");
  }
  const introspection = introspect(prompt, messages, body["tools"]);
  if (introspection !== null) return scriptedToolStream(provider, model, body, introspection);
  const scripted = toolScript(prompt, messages, body["tool_choice"]);
  if (scripted !== null) {
    return scriptedToolStream(
      provider,
      model,
      body,
      scripted.kind === "call" && prompt.includes("[narrate]")
        ? { ...scripted, preamble: FAKE_NARRATION }
        : scripted,
    );
  }
  // 续写：最后一条是 assistant（驱逐前流出的半句）→ 只补后半句。
  const continuing = last?.role === "assistant";
  const words = continuing
    ? ["…", "continued."]
    : `Echo: ${prompt.replace(/\[(slow|hang|gate:[^\]]+)\]/g, "").trim()}`.split(/(?<= )/);
  const hang = !continuing && prompt.includes("[hang]");
  const slow = prompt.includes("[slow]");
  const gate = /\[gate:([^\]]+)\]/.exec(prompt)?.[1] ?? null;

  const encoder = new TextEncoder();
  const frame = (payload: unknown) => encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);
  const chunk = (delta: Record<string, unknown>, finish: string | null) => ({
    id: "chatcmpl_fake_stream",
    object: "chat.completion.chunk",
    created: 1_761_300_000,
    model,
    choices: [{ index: 0, delta, finish_reason: finish }],
  });
  const promptTokens = fakePromptTokens(body);
  const completionTokens = words.length;
  const usage =
    provider === "openrouter"
      ? {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: promptTokens + completionTokens,
          cost: 0.000123,
        }
      : provider === "opencode_go"
        ? {
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: promptTokens + completionTokens,
            cost: 0,
            opencode: { billing_source: "go", list_cost: 0.001, allowance: FAKE_GO_ALLOWANCE },
          }
        : {
            prompt_tokens: promptTokens,
            completion_tokens: completionTokens,
            total_tokens: promptTokens + completionTokens,
            prompt_cache_hit_tokens: 0,
            prompt_cache_miss_tokens: promptTokens,
          };

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(frame(chunk({ role: "assistant", content: "" }, null)));
      const emitted = hang ? words.slice(0, (words.length + 1) >> 1) : words;
      for (const [index, word] of emitted.entries()) {
        if (slow) await new Promise((resolve) => setTimeout(resolve, FAKE_STREAM_SLOW_DELAY_MS));
        if (gate !== null && index === 1) await awaitFakeGate(gate);
        controller.enqueue(frame(chunk({ content: word }, null)));
      }
      // 挂住：不结束、不报错，等测试驱逐 DO。
      if (hang) return;
      controller.enqueue(frame(chunk({}, "stop")));
      controller.enqueue(frame({ ...chunk({}, null), choices: [], usage }));
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
  });
}

/** `[empty]` / `[stream-error]`：上游出错却回 200 的两种流（SIGLA-2086），只造 Chat Completions 形状。 */
function brokenStream(model: string, kind: "empty" | "error"): Response {
  const encoder = new TextEncoder();
  const frame = (payload: unknown) => encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);
  const chunk = (delta: Record<string, unknown>, finish: string | null) => ({
    id: "chatcmpl_fake_stream",
    object: "chat.completion.chunk",
    created: 1_761_300_000,
    model,
    choices: [{ index: 0, delta, finish_reason: finish }],
  });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(": keep-alive\n\n"));
      if (kind === "empty") {
        controller.enqueue(frame(chunk({ role: "assistant", content: "" }, null)));
        controller.enqueue(frame(chunk({}, "stop")));
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      } else {
        controller.enqueue(
          frame({ error: { message: "Internal Server Error", type: "server_error", code: 500 } }),
        );
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
  });
}

/** `[cutoff:MODEL]`：先吐出一个词，再回一帧 Chat Completions 错误体后关流。 */
function cutoffStream(model: string): Response {
  const encoder = new TextEncoder();
  const frame = (payload: unknown) => encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);
  const chunk = (delta: Record<string, unknown>) => ({
    id: "chatcmpl_fake_stream",
    object: "chat.completion.chunk",
    created: 1_761_300_000,
    model,
    choices: [{ index: 0, delta, finish_reason: null }],
  });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(frame(chunk({ role: "assistant", content: "" })));
      controller.enqueue(frame(chunk({ content: "Partial " })));
      controller.enqueue(
        frame({ error: { message: "Internal Server Error", type: "server_error", code: 500 } }),
      );
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
  });
}

/** `[reject:STATUS:MODEL]` 的状态码 → 造错误体的场景（各家原生形状，见 `errorStatus` / `errorBody`）。 */
const REJECT_SCENARIOS: Readonly<Partial<Record<string, FakeFailure>>> = {
  "401": "invalid",
  "402": "credit",
  "429": "ratelimit",
};

/** 带 tool_calls 的 assistant 消息没带上模型给出的 `reasoning_content`。 */
function dropsKimiReasoning(message: ChatMessage): boolean {
  const {
    role,
    tool_calls: toolCalls,
    reasoning_content: reasoning,
  } = message as ChatMessage & {
    readonly tool_calls?: unknown;
    readonly reasoning_content?: unknown;
  };
  return role === "assistant" && toolCalls !== undefined && reasoning !== FAKE_KIMI_REASONING;
}

const FAKE_KIMI_REASONING = "The user needs a tool here.";

/** `[narrate]` 时每次 tool 调用前吐出的文字。 */
export const FAKE_NARRATION = "Let me look that up. ";

type ToolScriptStep =
  | {
      readonly kind: "call";
      readonly tool: string;
      readonly callId: string;
      readonly args: string;
      readonly preamble?: string;
    }
  | { readonly kind: "answer"; readonly text: string };

/** `[system]` / `[tools]` / `[history]`：把请求里模型看到的 system prompt / tool 清单 / 非 system 消息原样答回来。 */
function introspect(
  prompt: string,
  messages: readonly ChatMessage[],
  tools: unknown,
): ToolScriptStep | null {
  if (prompt.includes("[system]")) {
    const system = messages.find((message) => message.role === "system");
    return { kind: "answer", text: `System: ${messageText(system)}` };
  }
  if (prompt.includes("[history]")) {
    const turns = messages
      .filter((message) => message.role !== "system")
      .map((message) => `${String(message.role)}: ${messageText(message)}`);
    return { kind: "answer", text: `History: ${turns.join(" | ")}` };
  }
  // `[schema:NAME]`（SIGLA-2393）：答回该 tool 的入参 JSON Schema（多连接时注入的 `connection` 枚举断言用）。
  const schema = /\[schema:([a-z_]+)\]/.exec(prompt);
  if (schema !== null) {
    const found = (Array.isArray(tools) ? tools : []).find(
      (tool: unknown) =>
        typeof tool === "object" &&
        tool !== null &&
        "function" in tool &&
        (tool.function as { name?: unknown }).name === schema[1],
    ) as { function: { parameters?: unknown } } | undefined;
    return {
      kind: "answer",
      text: `Schema: ${found === undefined ? "none" : JSON.stringify(found.function.parameters)}`,
    };
  }
  if (prompt.includes("[tools]")) {
    const names = (Array.isArray(tools) ? tools : []).map((tool: unknown) =>
      typeof tool === "object" && tool !== null && "function" in tool
        ? String((tool.function as { name?: unknown }).name)
        : "",
    );
    return { kind: "answer", text: `Tools: ${names.join(",")}` };
  }
  return null;
}

/** 解析 `[tool:NAME*N]`（可多个，按序）/ `[tool-forever:NAME]`：数本轮用户消息之后的 tool 结果，决定再调还是作答。 */
function toolScript(
  prompt: string,
  messages: readonly ChatMessage[],
  toolChoice: unknown = undefined,
): ToolScriptStep | null {
  const forever = /\[tool-forever:([a-z_]+)\]/.exec(prompt);
  // 入参 JSON 里可以有 `]` / `}]`（数组），故标记的收尾 `}]` 须后接空白、下一个标记或结尾。
  const steps = [
    ...prompt.matchAll(/\[tool:([a-z_]+)(?:\*(\d+))?(?:@(\{.*?\}))?\](?=\s|\[|$)/g),
  ].flatMap((match) =>
    Array.from({ length: Number(match[2] ?? "1") }, () => ({
      tool: match[1]!,
      args: match[3] ?? "{}",
    })),
  );
  if (forever === null && steps.length === 0) return null;
  const lastUserIndex = messages.findLastIndex((message) => message.role === "user");
  const results = messages.slice(lastUserIndex + 1).filter((message) => message.role === "tool");
  const next = forever !== null ? { tool: forever[1]!, args: "{}" } : steps[results.length];
  // `tool_choice: "none"`（单 Run 增量预算用完后，SIGLA-2010）：真 provider 不会再调 tool，替身照做，直接作答
  if (next !== undefined && toolChoice !== "none") {
    return {
      kind: "call",
      tool: next.tool,
      callId: `call_fake_${String(results.length + 1)}`,
      args: next.args,
    };
  }
  const lastResult = messageText(results.at(-1)).slice(0, 120);
  return {
    kind: "answer",
    text: `Done after ${String(results.length)} tool results; last: ${lastResult}`,
  };
}

/** Chat Completions 流式形状的一步：tool_calls 或一段文字。 */
function scriptedToolStream(
  provider: ModelProvider,
  model: string,
  request: Record<string, unknown>,
  step: ToolScriptStep,
): Response {
  const encoder = new TextEncoder();
  const frame = (payload: unknown) => encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);
  const chunk = (delta: Record<string, unknown>, finish: string | null) => ({
    id: "chatcmpl_fake_tool",
    object: "chat.completion.chunk",
    created: 1_761_300_000,
    model,
    choices: [{ index: 0, delta, finish_reason: finish }],
  });
  const promptTokens = fakePromptTokens(request);
  const usage = {
    prompt_tokens: promptTokens,
    completion_tokens: 5,
    total_tokens: promptTokens + 5,
  };
  const body = [
    frame(chunk({ role: "assistant", content: "" }, null)),
    ...(step.kind === "call"
      ? [
          ...(provider === "kimi"
            ? [frame(chunk({ reasoning_content: FAKE_KIMI_REASONING }, null))]
            : []),
          ...(step.preamble === undefined ? [] : [frame(chunk({ content: step.preamble }, null))]),
          frame(
            chunk(
              {
                tool_calls: [
                  {
                    index: 0,
                    id: step.callId,
                    type: "function",
                    function: { name: step.tool, arguments: step.args },
                  },
                ],
              },
              null,
            ),
          ),
          frame(chunk({}, "tool_calls")),
        ]
      : [frame(chunk({ content: step.text }, null)), frame(chunk({}, "stop"))]),
    frame({ ...chunk({}, null), choices: [], usage }),
    encoder.encode("data: [DONE]\n\n"),
  ];
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const part of body) controller.enqueue(part);
        controller.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } },
  );
}

/**
 * Anthropic Messages 流式（SIGLA-2389，原生延迟加载）：把请求译成 Chat Completions 形状的消息，复用 `[tools]` / `[tool:…]` 脚本，
 * 按 Messages 的 SSE 事件吐回。照真 API 的三条 400（`docs/spikes/connector-native-defer/FINDINGS.md`）：全部 tool 都延迟；
 * `tool_reference` 指向 tools 里没有的名字；`tool_reference` 与别的内容混在同一个 `tool_result` 里。`[tools]` 答的是模型看得到的：非延迟的 + 历史里被引用过的。
 */
function anthropicStreamResponse(model: string, body: Record<string, unknown>): Response {
  const tools = (Array.isArray(body["tools"]) ? body["tools"] : []) as Record<string, unknown>[];
  const declared = new Set(tools.map((tool) => String(tool["name"])));
  if (tools.length > 0 && tools.every((tool) => tool["defer_loading"] === true)) {
    return anthropicError(
      "At least one tool must have defer_loading=false. All tools cannot be deferred.",
    );
  }
  const referenced: string[] = [];
  const messages: ChatMessage[] = [];
  const system = body["system"];
  if (system !== undefined) messages.push({ role: "system", content: system });
  for (const message of (Array.isArray(body["messages"])
    ? body["messages"]
    : []) as ChatMessage[]) {
    const content = message.content;
    if (message.role !== "user" || !Array.isArray(content)) {
      messages.push(message);
      continue;
    }
    const text: unknown[] = [];
    for (const block of content as Record<string, unknown>[]) {
      if (block["type"] !== "tool_result") {
        text.push(block);
        continue;
      }
      const result = block["content"];
      const parts = (Array.isArray(result) ? result : [{ type: "text", text: result }]) as Record<
        string,
        unknown
      >[];
      if (
        parts.some((part) => part["type"] === "tool_reference") &&
        parts.some((part) => part["type"] !== "tool_reference")
      ) {
        return anthropicError(
          "Tool definitions/code execution functions cannot be mixed with other content",
        );
      }
      for (const part of parts) {
        if (part["type"] !== "tool_reference") continue;
        const name = String(part["tool_name"]);
        if (!declared.has(name)) {
          return anthropicError(`Tool reference '${name}' not found in available tools`);
        }
        referenced.push(name);
      }
      messages.push({ role: "tool", content: parts.filter((part) => part["type"] === "text") });
    }
    // 与 tool_result 同一条 user 消息里的文字是结果的附注（不是新一轮用户发言）：并进最后一条 tool 结果
    const results = (content as Record<string, unknown>[]).some(
      (block) => block["type"] === "tool_result",
    );
    if (results && text.length > 0) {
      const last = messages.at(-1);
      messages[messages.length - 1] = {
        role: "tool",
        content: [...(last?.content as unknown[]), ...text],
      };
    } else if (text.length > 0) messages.push({ role: "user", content: text });
  }
  const visible = tools
    .filter((tool) => tool["defer_loading"] !== true || referenced.includes(String(tool["name"])))
    .map((tool) => ({ function: { name: tool["name"] } }));
  const lastUser = [...messages].reverse().find((message) => message.role === "user");
  const prompt = messageText(lastUser).replace(SENT_DATE_STAMP_PATTERN, "");
  const toolChoice = body["tool_choice"] as { readonly type?: unknown } | undefined;
  const step: ToolScriptStep = introspect(prompt, messages, visible) ??
    toolScript(prompt, messages, toolChoice?.type === "none" ? "none" : undefined) ?? {
      kind: "answer",
      text: `Echo: ${prompt.trim()}`,
    };

  const encoder = new TextEncoder();
  const event = (type: string, payload: Record<string, unknown>) =>
    encoder.encode(`event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`);
  const blocks =
    step.kind === "call"
      ? [
          { type: "tool_use", id: `toolu_${step.callId}`, name: step.tool, input: {} },
          { type: "input_json_delta", partial_json: step.args },
        ]
      : [
          { type: "text", text: "" },
          { type: "text_delta", text: step.text },
        ];
  const frames = [
    event("message_start", {
      message: {
        id: "msg_fake_stream",
        type: "message",
        role: "assistant",
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: fakePromptTokens(body), output_tokens: 1 },
      },
    }),
    event("content_block_start", { index: 0, content_block: blocks[0] }),
    event("content_block_delta", { index: 0, delta: blocks[1] }),
    event("content_block_stop", { index: 0 }),
    event("message_delta", {
      delta: { stop_reason: step.kind === "call" ? "tool_use" : "end_turn", stop_sequence: null },
      usage: { output_tokens: 5 },
    }),
    event("message_stop", {}),
  ];
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const frame of frames) controller.enqueue(frame);
        controller.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } },
  );
}

function anthropicError(message: string): Response {
  return json(400, { type: "error", error: { type: "invalid_request_error", message } });
}

export function createFakeProviders(): FakeProviders {
  const requests: FakeProviderRequest[] = [];
  const fakeFetch: typeof fetch = (input, init) =>
    handleFakeProviderRequest(new Request(input, init), (entry) => requests.push(entry));
  return { fetch: fakeFetch, requests };
}

/** nginx 中转连不上上游时的 502（HTML 体，不是 provider 的 JSON 错误形状）。 */
function badGateway(): Response {
  return new Response(
    "<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>",
    { status: 502, headers: { "content-type": "text/html" } },
  );
}

function json(
  status: number,
  body: unknown,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...extraHeaders },
  });
}

type FakeFailure = Exclude<
  FakeScenario,
  "ok" | "cnonly" | "limited" | "redirect" | "blocked" | "nomodels"
>;

function errorStatus(provider: ModelProvider, scenario: FakeFailure): number {
  switch (scenario) {
    case "invalid":
      return 401;
    case "credit":
      if (provider === "openai" || provider === "kimi" || provider === "glm") return 429;
      if (provider === "opencode_go") return 402;
      return provider === "anthropic" ? 400 : 402;
    case "ratelimit":
    case "codingplan":
      return 429;
    case "down":
      return 503;
    case "iplocked":
      return 403;
  }
}

function errorBody(provider: ModelProvider, scenario: FakeFailure): unknown {
  if (provider === "kimi") {
    const type = {
      invalid: "invalid_authentication_error",
      credit: "exceeded_current_quota_error",
      ratelimit: "rate_limit_reached_error",
      down: "engine_overloaded_error",
      codingplan: "rate_limit_reached_error",
      iplocked: "permission_denied_error",
    }[scenario];
    return { error: { type, message: scenario } };
  }
  if (provider === "opencode_go") {
    const type = {
      invalid: "authentication_error",
      credit: "invalid_request_error",
      ratelimit: "rate_limit_error",
      down: "server_error",
      codingplan: "rate_limit_error",
      iplocked: "permission_error",
    }[scenario];
    return { error: { type, message: scenario } };
  }
  if (provider === "glm") {
    const code = {
      invalid: "1000",
      credit: "1113",
      ratelimit: "1302",
      down: "1234",
      codingplan: "1315",
      iplocked: "1220",
    }[scenario];
    return { error: { code, message: scenario } };
  }
  if (provider === "anthropic") {
    const type = {
      invalid: "authentication_error",
      credit: "invalid_request_error",
      ratelimit: "rate_limit_error",
      down: "overloaded_error",
      codingplan: "rate_limit_error",
      iplocked: "permission_error",
    }[scenario];
    const message =
      scenario === "credit" ? "You have reached your specified API usage limits." : "error";
    return { type: "error", error: { type, message } };
  }
  if (provider === "openai" && scenario === "credit")
    return {
      error: {
        message: "You exceeded your current quota.",
        type: "insufficient_quota",
        code: "credit_balance_exhausted",
      },
    };
  return { error: { message: scenario, code: errorStatus(provider, scenario) } };
}

/** 各家原生的上下文溢出错误体（出处见 `classifyProviderError.ts`）。 */
function overflowBody(provider: ModelProvider): unknown {
  switch (provider) {
    case "deepseek":
      return {
        error: {
          message:
            "This model's maximum context length is 1048576 tokens. However, you requested 1173250 tokens (1173234 in the messages, 16 in the completion). Please reduce the length of the messages or completion. (request_id: 47521e93-e5c7-4042-9169-83f30b94d7ea)",
          type: "invalid_request_error",
          param: null,
          code: "invalid_request_error",
        },
      };
    case "openai":
      return {
        error: {
          message: "Your input exceeds the context window of this model.",
          type: "invalid_request_error",
          code: "context_length_exceeded",
        },
      };
    case "anthropic":
      return {
        type: "error",
        error: {
          type: "invalid_request_error",
          message: "prompt is too long: 1048577 tokens > 1000000 maximum",
        },
      };
    case "openrouter":
      return {
        error: {
          code: 400,
          message: "This endpoint's maximum context length is 1048576 tokens.",
          metadata: { error_type: "context_length_exceeded" },
        },
      };
    case "kimi":
      return { error: { type: "invalid_request_error", message: "Input token length too long" } };
    case "glm":
      return { error: { code: "1261", message: "Prompt too long" } };
    case "opencode_go":
      return {
        error: {
          type: "invalid_request_error",
          message: "This model's maximum context length is 1000000 tokens.",
        },
      };
    case "custom":
      return { error: { message: "This model's maximum context length is 8192 tokens." } };
  }
}

/** 自定义端点的非流式回应：验活要求调 ping 时回 tool_calls（不支持 tool 的模型只回文字）。 */
function customProbeBody(model: string, text: string): unknown {
  const callsTool = text.includes("ping") && model !== FAKE_CUSTOM_NO_TOOL_MODEL;
  const message = callsTool
    ? {
        role: "assistant",
        content: null,
        tool_calls: [
          { id: "call_fake_ping", type: "function", function: { name: "ping", arguments: "{}" } },
        ],
      }
    : { role: "assistant", content: "pong" };
  return {
    id: "chatcmpl_fake",
    object: "chat.completion",
    created: 1_761_300_000,
    model,
    choices: [{ index: 0, message, finish_reason: callsTool ? "tool_calls" : "stop" }],
    usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
  };
}

function successBody(provider: Exclude<ModelProvider, "custom">, model: string): unknown {
  switch (provider) {
    case "anthropic":
      return {
        id: "msg_fake",
        type: "message",
        role: "assistant",
        model,
        content: [{ type: "text", text: "p" }],
        stop_reason: "max_tokens",
        stop_sequence: null,
        usage: { input_tokens: 5, output_tokens: 1 },
      };
    case "openai":
      return {
        id: "resp_fake",
        object: "response",
        created_at: 1_761_300_000,
        status: "incomplete",
        model,
        output: [],
        incomplete_details: { reason: "max_output_tokens" },
        usage: {
          input_tokens: 5,
          input_tokens_details: { cached_tokens: 0 },
          output_tokens: 16,
          output_tokens_details: { reasoning_tokens: 16 },
          total_tokens: 21,
        },
      };
    case "deepseek":
    case "openrouter":
    case "kimi":
    case "glm":
    case "opencode_go":
      return {
        id: "chatcmpl_fake",
        object: "chat.completion",
        created: 1_761_300_000,
        model,
        choices: [
          { index: 0, message: { role: "assistant", content: "p" }, finish_reason: "length" },
        ],
        usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
      };
  }
}
