// 请求探针（SIGLA-2004）：替身跑在 vitest 的 node 进程里（miniflare `outboundService`），集成测试跑在 workerd 里，两边不共享内存。
// 带 `[probe:ID]` 标记的模型请求，替身在 node 侧按 ID 记一条度量（不存请求体：一年线程的请求体动辄几百 KB）；
// 测试从 workerd 里 `fetch(FAKE_PROBE_ORIGIN + "/requests?probe=ID")` 取回——测试代码的出站 fetch 同样落到 `outboundService`。
// 标记通常写进 bot 的职能说明（进 system prompt，主调用每次都带）；摘要请求不带 system prompt，就写进一条用户消息。
import type { ModelProvider } from "@sigla/agent-tooling";

import {
  fakePromptTokens,
  measureProviderRequestBody,
  type RequestMeasure,
} from "./requestMeasure";

export const FAKE_PROBE_HOST = "fake-probe.test";
export const FAKE_PROBE_ORIGIN = `https://${FAKE_PROBE_HOST}`;

export interface ProbedRequest {
  readonly provider: ModelProvider;
  readonly model: string;
  /** 请求打到的主机（托管 OpenCode Go 经中转出站的证据，ADR-0312 §7）。 */
  readonly host: string;
  readonly path: string;
  /** 出站 `User-Agent`；没带 → null。 */
  readonly userAgent: string | null;
  /** 出站 `x-opencode-session`（OpenCode Go 按线程哈希）；没带 → null。 */
  readonly opencodeSession: string | null;
  readonly stream: boolean;
  /** 带 tools 的是主调用；摘要请求不带。 */
  readonly withTools: boolean;
  readonly measure: RequestMeasure;
  /** 替身对这次请求回报的 `prompt_tokens`（与 `measure` 独立：测试可以拿两者对账）。 */
  readonly reportedPromptTokens: number;
  /** 请求体的输出上限（Chat Completions 的 `max_tokens`）；没带 → null。 */
  readonly maxTokens: number | null;
  /** 请求里每条 tool 结果消息的正文码点数（按出现顺序），单 tool 输出上限的独立证据。 */
  readonly toolResultChars: readonly number[];
  /** DeepSeek 的 `thinking.type`（摘要请求关 thinking 的证据）；没带 → null。 */
  readonly thinking: string | null;
  /** 第一条 user 消息的正文前 8,000 字：主调用里是前置的压缩摘要（有压缩时），测试据此断言账本 / 降级格式到达了模型。 */
  readonly firstUserText: string;
  /**
   * 以 `[` 开头的 user 消息正文（按出现顺序，各前 8,000 字）：平台前置的摘要、审批台账块、插回的审批回执都是这一形态，测试据此断言
   * 它们到达了模型、在哪一段（台账块 vs 原地回执）。
   */
  readonly bracketedUserTexts: readonly string[];
  /** 摘要请求里写动作的行（`[写 …]` / `[回执 …]`，全文里逐行找，不受 8,000 字截断）：摘要输入带上了哪些审批结论的证据。 */
  readonly writeLines: readonly string[];
  /** 每条 assistant 消息的正文（按出现顺序，各前 8,000 字）：Routine 视图不带聊天助手回复的证据（SIGLA-2014）。 */
  readonly assistantTexts: readonly string[];
  /** 请求体的 `tool_choice`（字符串形态；单 Run 增量预算用完后为 `none`）；没带 → null。 */
  readonly toolChoice: string | null;
  /** 请求体 `tools` 数组的原样 JSON（SIGLA-2389）：原生延迟路径下加载新 tool 前后逐字节比对。 */
  readonly toolsJson: string;
  /** 带 `defer_loading: true` 的 tool 名（Anthropic 原生延迟）。 */
  readonly deferredTools: readonly string[];
  /** 历史里 tool 结果携带的 `tool_reference` 名（按出现顺序）。 */
  readonly toolReferences: readonly string[];
  /** Anthropic 请求级 `cache_control.type`（自动缓存）；没带 → null。 */
  readonly cacheControl: string | null;
  /** OpenRouter 的路由偏好 `provider`（SIGLA-2397：zdr / data_collection 的证据）；没带 → null。 */
  readonly providerRouting: unknown;
  /** 请求体 `messages` 的原样 JSON（SIGLA-2397：不可训练内容没有送到不合规模型的证据）。 */
  readonly messagesJson: string;
}

function anthropicToolReferences(body: Record<string, unknown>): string[] {
  const messages: unknown[] = Array.isArray(body["messages"]) ? body["messages"] : [];
  return messages.flatMap((message) => {
    const content = (message as { content?: unknown }).content;
    if (!Array.isArray(content)) return [];
    return content.flatMap((block: unknown) => {
      const result = (block as { type?: unknown; content?: unknown }).content;
      if ((block as { type?: unknown }).type !== "tool_result" || !Array.isArray(result)) return [];
      return result.flatMap((part: unknown) =>
        (part as { type?: unknown }).type === "tool_reference"
          ? [String((part as { tool_name?: unknown }).tool_name)]
          : [],
      );
    });
  });
}

function thinkingType(body: Record<string, unknown>): string | null {
  const thinking = body["thinking"];
  if (typeof thinking !== "object" || thinking === null) return null;
  const type = (thinking as { type?: unknown }).type;
  return typeof type === "string" ? type : null;
}

function toolResultChars(body: Record<string, unknown>): number[] {
  const messages: unknown[] = Array.isArray(body["messages"]) ? body["messages"] : [];
  return messages.flatMap((message) => {
    if (typeof message !== "object" || message === null) return [];
    const { role, content } = message as { role?: unknown; content?: unknown };
    if (role !== "tool") return [];
    return [Array.from(typeof content === "string" ? content : JSON.stringify(content)).length];
  });
}

/** 每条 user 消息的正文，各前 8,000 字。 */
function userTexts(body: Record<string, unknown>, maxChars = 8_000): string[] {
  return roleTexts(body, "user", maxChars);
}

/** 某个角色每条消息的正文，各前 `maxChars` 字。 */
function roleTexts(body: Record<string, unknown>, wanted: string, maxChars: number): string[] {
  const messages: unknown[] = Array.isArray(body["messages"]) ? body["messages"] : [];
  return messages.flatMap((message) => {
    if (typeof message !== "object" || message === null) return [];
    const { role, content } = message as { role?: unknown; content?: unknown };
    if (role !== wanted) return [];
    const text =
      typeof content === "string"
        ? content
        : Array.isArray(content)
          ? content
              .map((part: unknown) =>
                typeof part === "object" && part !== null && "text" in part
                  ? String(part.text)
                  : "",
              )
              .join("")
          : "";
    return [Array.from(text).slice(0, maxChars).join("")];
  });
}

const PROBE = /\[probe:([\w-]{1,64})\]/;
const log = new Map<string, ProbedRequest[]>();

export function recordProbedRequest(
  provider: ModelProvider,
  url: URL,
  headers: Headers,
  body: Record<string, unknown> | null,
  text: string,
): void {
  const probe = PROBE.exec(text)?.[1];
  if (probe === undefined || body === null) return;
  const entries = log.get(probe) ?? [];
  const users = userTexts(body);
  entries.push({
    provider,
    model: typeof body["model"] === "string" ? body["model"] : "unknown",
    host: url.hostname,
    path: url.pathname,
    userAgent: headers.get("user-agent"),
    opencodeSession: headers.get("x-opencode-session"),
    stream: body["stream"] === true,
    withTools: Array.isArray(body["tools"]) && body["tools"].length > 0,
    measure: measureProviderRequestBody(body),
    reportedPromptTokens: fakePromptTokens(body),
    maxTokens: typeof body["max_tokens"] === "number" ? body["max_tokens"] : null,
    toolResultChars: toolResultChars(body),
    thinking: thinkingType(body),
    toolChoice: typeof body["tool_choice"] === "string" ? body["tool_choice"] : null,
    toolsJson: JSON.stringify(body["tools"] ?? []),
    deferredTools: (Array.isArray(body["tools"]) ? body["tools"] : []).flatMap((tool: unknown) =>
      (tool as { defer_loading?: unknown }).defer_loading === true
        ? [String((tool as { name?: unknown }).name)]
        : [],
    ),
    toolReferences: anthropicToolReferences(body),
    cacheControl:
      typeof body["cache_control"] === "object" && body["cache_control"] !== null
        ? String((body["cache_control"] as { type?: unknown }).type)
        : null,
    providerRouting: body["provider"] ?? null,
    messagesJson: JSON.stringify(body["messages"] ?? []),
    firstUserText: users[0] ?? "",
    bracketedUserTexts: users.filter((text) => text.startsWith("[")),
    assistantTexts: roleTexts(body, "assistant", 8_000),
    writeLines: userTexts(body, Number.POSITIVE_INFINITY)
      .flatMap((text) => text.split("\n"))
      // eslint-disable-next-line no-restricted-syntax -- 摘要输入的协议行前缀（summaryInput.ts），不是 UI 文案
      .filter((line) => line.startsWith("[写 ") || line.startsWith("[回执 ")),
  });
  log.set(probe, entries);
}

/** `GET /requests?probe=ID` 读回、`DELETE /requests?probe=ID` 清掉；不是探针主机 → null。 */
/** 流式闸门（`[gate:KEY]`，SIGLA-2321）：已放行的 key，与还在等的流。 */
const releasedGates = new Set<string>();
const waitingGates = new Map<string, (() => void)[]>();

/** 替身流在这里停住，直到测试放行同一个 key（先放行后到也直接过）。 */
export function awaitFakeGate(key: string): Promise<void> {
  if (releasedGates.has(key)) return Promise.resolve();
  return new Promise((resolve) => {
    waitingGates.set(key, [...(waitingGates.get(key) ?? []), resolve]);
  });
}

function releaseGate(key: string): void {
  releasedGates.add(key);
  for (const resolve of waitingGates.get(key) ?? []) resolve();
  waitingGates.delete(key);
}

export function handleProbeRequest(request: Request): Response | null {
  const url = new URL(request.url);
  if (url.hostname !== FAKE_PROBE_HOST) return null;
  const gate = url.searchParams.get("gate");
  if (url.pathname === "/gates" && gate !== null && request.method === "POST") {
    releaseGate(gate);
    return new Response(null, { status: 204 });
  }
  const probe = url.searchParams.get("probe");
  if (url.pathname !== "/requests" || probe === null)
    return new Response("not found", { status: 404 });
  if (request.method === "DELETE") {
    log.delete(probe);
    return new Response(null, { status: 204 });
  }
  return Response.json({ requests: log.get(probe) ?? [] });
}

/** workerd 侧放行 `[gate:KEY]` 停住的替身流（集成测试用）：要在「回答流到一半」这一刻断言时，不靠慢吐的墙钟窗口。 */
export async function releaseFakeGate(key: string): Promise<void> {
  const response = await fetch(`${FAKE_PROBE_ORIGIN}/gates?gate=${encodeURIComponent(key)}`, {
    method: "POST",
  });
  if (!response.ok) throw new Error(`fake gate unavailable: ${String(response.status)}`);
}

/** workerd 侧的读法（集成测试用）。 */
export async function readProbedRequests(probe: string): Promise<ProbedRequest[]> {
  const response = await fetch(`${FAKE_PROBE_ORIGIN}/requests?probe=${encodeURIComponent(probe)}`);
  if (!response.ok) throw new Error(`probe log unavailable: ${String(response.status)}`);
  return ((await response.json()) as { requests: ProbedRequest[] }).requests;
}
