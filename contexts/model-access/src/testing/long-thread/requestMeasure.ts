// 请求体度量（SIGLA-2004，ADR-0242「验收」）：量出发给模型的请求有多大（字节 + 模型看得到的文字的 CJK 估算），
// 「每次模型调用输入有硬上限」这条断言量的是这里，不信 Run 记下的用量。
// 注意：替身回报的 `prompt_tokens` 也由这里的估算 × 1.16 得出，两者同源——拿回报值对估算做对账是循环论证；
// 测试要的独立证据是字节数，以及测试对自己发出去的原文现算的估算（见 longThread.integration.test.ts）。
//
// 估算系数是 SIGLA-1968 的 CJK 感知估算（CJK 0.58 / 拉丁字母 0.15 / 其他 0.6 每字符）。这里刻意不复用产品侧的估算函数：
// 验产品的尺子不能是产品自己。

/** SIGLA-1998 实测：deepseek-flash 的 `prompt_tokens` ≈ CJK 估算 × 1.16（p10–p90 1.15–1.18）。 */
export const FAKE_PROMPT_TOKENS_PER_ESTIMATE = 1.16;

// 用 RegExp 构造器写转义：字面量里的 \u3000（全角空格）会被格式化器还原成原字符，撞 no-irregular-whitespace。
const CJK = new RegExp("[\\u2E80-\\u9FFF\\uF900-\\uFAFF\\uFF00-\\uFFEF\\u3000-\\u303F]");
const ALPHA = /[A-Za-z]/;

/** 四舍五入到整数 token（token 数不是金融值；仓库禁 Math.round 是金融取整闸，这里用 trunc 等价写法）。 */
function roundTokens(value: number): number {
  return Math.trunc(value + 0.5);
}

/** CJK 感知的 token 估算（按 Unicode 码点计）。 */
export function estimateCjkTokens(text: string): number {
  let cjk = 0;
  let alpha = 0;
  let other = 0;
  for (const char of text) {
    if (CJK.test(char)) cjk += 1;
    else if (ALPHA.test(char)) alpha += 1;
    else other += 1;
  }
  return roundTokens(0.58 * cjk + 0.15 * alpha + 0.6 * other);
}

export interface RequestMeasure {
  /** 请求体 JSON 的 UTF-8 字节数。 */
  readonly bytes: number;
  /** 模型看得到的文字（各消息正文、assistant 的 tool 调用、tool 定义 JSON）的码点数。 */
  readonly modelChars: number;
  /** 同一段文字的 CJK 估算。 */
  readonly estimatedTokens: number;
  readonly messages: number;
  readonly tools: number;
}

type Message = { readonly content?: unknown; readonly tool_calls?: unknown };

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part: unknown) =>
      typeof part === "object" && part !== null && "text" in part ? String(part.text) : "",
    )
    .join("");
}

function toolCallText(toolCalls: unknown): string {
  if (!Array.isArray(toolCalls)) return "";
  return toolCalls
    .map((call: unknown) => {
      const fn = (call as { function?: { name?: unknown; arguments?: unknown } } | null)?.function;
      const name = typeof fn?.name === "string" ? fn.name : "";
      const args = typeof fn?.arguments === "string" ? fn.arguments : "";
      return name + args;
    })
    .join("");
}

/** 只认 Chat Completions 形状（DeepSeek / OpenRouter / Kimi / GLM / 自定义端点），与流式替身覆盖的几家一致。 */
function modelVisibleText(body: Record<string, unknown>): string {
  const messages = (Array.isArray(body["messages"]) ? body["messages"] : []) as Message[];
  const tools: unknown[] = Array.isArray(body["tools"]) ? body["tools"] : [];
  const conversation = messages
    .map((message) => contentText(message.content) + toolCallText(message.tool_calls))
    .join("");
  return tools.length === 0 ? conversation : conversation + JSON.stringify(tools);
}

export function measureProviderRequestBody(body: Record<string, unknown>): RequestMeasure {
  const text = modelVisibleText(body);
  return {
    bytes: new TextEncoder().encode(JSON.stringify(body)).byteLength,
    modelChars: Array.from(text).length,
    estimatedTokens: estimateCjkTokens(text),
    messages: Array.isArray(body["messages"]) ? body["messages"].length : 0,
    tools: Array.isArray(body["tools"]) ? body["tools"].length : 0,
  };
}

/** 替身回报的 `prompt_tokens`：请求体估算 × 1.16，随请求体变化（不回固定值）。 */
export function fakePromptTokens(body: Record<string, unknown>): number {
  const scaled = estimateCjkTokens(modelVisibleText(body)) * FAKE_PROMPT_TOKENS_PER_ESTIMATE;
  return roundTokens(scaled);
}
