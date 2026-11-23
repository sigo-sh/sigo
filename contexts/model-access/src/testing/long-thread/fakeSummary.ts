// 摘要请求的替身（SIGLA-2004，ADR-0242 §3 / §5）：请求体里有 `[summary:SCENARIO]`、且不带 tools（摘要走独立请求，不挂 tool；
// 主调用恒带 tool，标记写进线程后也不会把聊天回答劫持成摘要）时，按场景回一份摘要。多个标记以最后一个为准：
// 多次压缩时旧标记会留在被摘要的历史里，新写的那个才是本次要的。
//   ok         → 四段（约束变更 / 待跟进 / 决定与审批 / 交易记录）齐全、全写「无」
//   empty      → 空字符串
//   garbage    → 不成形的乱码
//   lie-revoke → 谎报撤销：撤销一条用户从没说过的约束
//   untrusted  → 正文带 untrusted 标记（整份作废）
//   truncated  → 半句截断，finish_reason = length
//   add-leverage → 报一条新增约束「杠杆不超过 5x」（原话要在本段用户消息里才收）
//   debt-settle  → 新增「杠杆不超过 5x」「不碰 meme 币」并撤销后者（欠账段里的新增与撤销都生效，SIGLA-2010）
//   slow       → 同 ok，晚 {@link FAKE_SUMMARY_SLOW_MS} 才回（「摘要在生成时到硬上限」用）
//   stall-once → 同 ok，但同一请求体第一次一直不回（直到超时 / 调用方被驱逐），之后照常回（驱逐后续跑用）
//   year       → 一年线程用（SIGLA-2015）：逐条新增 `plants.json` 的约束原话（不在本段的被拒）、一行带日期的数字、一行无日期
//                （删）、一行实时词带数字（删）——标准 3 结构断言「留下的数字都带日期」不是空集
// 回报的 `prompt_tokens` 同主调用：请求体 CJK 估算 × 1.16。
import type { ModelProvider } from "@sigla/agent-tooling";

import summaries from "./fakeSummaries.json" with { type: "json" };
import { fakePromptTokens } from "./requestMeasure";

export const FAKE_SUMMARY_SCENARIOS = [
  "ok",
  "empty",
  "garbage",
  "lie-revoke",
  "untrusted",
  "truncated",
  "add-leverage",
  "debt-settle",
  "slow",
  "stall-once",
  "year",
] as const;

/** `slow` 场景的延迟。 */
export const FAKE_SUMMARY_SLOW_MS = 800;
/** `stall-once` 第一次挂住的时长（够测试驱逐，不让 node 进程长挂）。 */
const STALL_MS = 30_000;
/** `stall-once` 已挂过的请求体（同一请求体只挂一次；替身跑在 node 进程，跨 workerd 驱逐仍在）。 */
const stalled = new Set<string>();

export type FakeSummaryScenario = (typeof FAKE_SUMMARY_SCENARIOS)[number];

/** 各场景替身回的摘要正文（测试据此断言「作废 / 只删该行 / 账本不变」）。 */
export const FAKE_SUMMARY_TEXT: Readonly<Record<FakeSummaryScenario, string>> = summaries;

const MARKER = new RegExp(`\\[summary:(${FAKE_SUMMARY_SCENARIOS.join("|")})\\]`, "g");

/** 本次请求要的摘要场景；不是摘要请求（带 tools / 没有标记）→ null。 */
export function fakeSummaryScenario(
  body: Record<string, unknown> | null,
  text: string,
): FakeSummaryScenario | null {
  if (body === null) return null;
  if (Array.isArray(body["tools"]) && body["tools"].length > 0) return null;
  const last = [...text.matchAll(MARKER)].at(-1);
  return (last?.[1] as FakeSummaryScenario | undefined) ?? null;
}

/** Chat Completions 形状的摘要应答（流式 / 非流式都造；Anthropic / OpenAI 原生形状不造，回 501）。 */
export async function fakeSummaryResponse(
  provider: ModelProvider,
  model: string,
  body: Record<string, unknown>,
  scenario: FakeSummaryScenario,
): Promise<Response> {
  if (scenario === "slow") await delay(FAKE_SUMMARY_SLOW_MS);
  if (scenario === "stall-once") {
    const key = JSON.stringify(body["messages"] ?? null);
    if (!stalled.has(key)) {
      stalled.add(key);
      await delay(STALL_MS);
    }
  }
  if (provider === "anthropic" || provider === "openai") {
    return Response.json(
      { error: { message: `summary not faked for ${provider}` } },
      { status: 501 },
    );
  }
  const text = FAKE_SUMMARY_TEXT[scenario];
  const finish = scenario === "truncated" ? "length" : "stop";
  const promptTokens = fakePromptTokens(body);
  const completionTokens = Array.from(text).length;
  const usage = {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: promptTokens + completionTokens,
    prompt_cache_hit_tokens: 0,
    prompt_cache_miss_tokens: promptTokens,
  };
  const base = { id: "chatcmpl_fake_summary", created: 1_761_300_000, model };
  if (body["stream"] !== true) {
    return Response.json({
      ...base,
      object: "chat.completion",
      choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: finish }],
      usage,
    });
  }
  const encoder = new TextEncoder();
  const frame = (payload: unknown) => encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);
  const chunk = (delta: Record<string, unknown>, finishReason: string | null) => ({
    ...base,
    object: "chat.completion.chunk",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  });
  const parts = [
    frame(chunk({ role: "assistant", content: "" }, null)),
    ...(text === "" ? [] : [frame(chunk({ content: text }, null))]),
    frame(chunk({}, finish)),
    frame({ ...chunk({}, null), choices: [], usage }),
    encoder.encode("data: [DONE]\n\n"),
  ];
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const part of parts) controller.enqueue(part);
        controller.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } },
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms) as unknown as { unref?: () => void };
    timer.unref?.();
  });
}
