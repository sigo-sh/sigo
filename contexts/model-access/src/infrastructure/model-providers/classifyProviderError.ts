import type { ModelErrorCode, ModelProvider } from "@sigla/agent-tooling";

/** provider 返回的非 2xx 响应（AI SDK `APICallError` 的 status / body / headers）。 */
export interface ProviderErrorResponse {
  readonly status: number;
  readonly body: string | undefined;
  readonly headers: Readonly<Record<string, string>>;
}

/**
 * 各家 provider 的失败归一（SIGLA-1635）。只看 status 会错：OpenAI 余额耗尽是 429、Anthropic 自设消费上限
 * 是 400。各家判据出处：
 * - Anthropic https://platform.claude.com/docs/en/api/errors（401 auth / 402 billing / 400 spend limit（只能按 message
 *   判，措辞改了会退化成 model_unavailable——保存时拒、不改状态，失败方向安全） /
 *   429 rate limit；429 不论有无 retry-after 一律按限流——月度 cap 的 429 误判成限流只会多退避，不会把一把
 *   好 key 标成失效）
 * - OpenAI https://developers.openai.com/api/docs/guides/error-codes（429 + `credit_balance_exhausted` /
 *   `insufficient_quota` = 余额耗尽，其余 429 = 限流）
 * - DeepSeek https://api-docs.deepseek.com/quick_start/error_codes（401 / 402 Insufficient Balance / 429）
 * - OpenRouter https://openrouter.ai/docs/api-reference/errors（401 / 402 余额或 key limit / 429）
 * - Kimi https://platform.kimi.ai/docs/api/errors（429 分余额和限流两种 `type`；403 `permission_denied_error` = 组织开了
 *   [IP 白名单](https://platform.kimi.com/docs/guide/org-best-practice)）
 * - GLM https://docs.z.ai/api-reference/api-code（429 按 `code` 分：`1113` 余额不足，`1309` / `1311` / `1315` 编程套餐）
 * - OpenCode Go（ADR-0287 §9，形态实测见 docs/spikes/bot-opencode-go/FINDINGS.md §3）：401 `authentication_error`；400 `MissingSessionID` 是我方缺陷，
 *   归 `upstream_error`；402（开了 Extra Usage 且余额耗尽）与 429 都归 `plan_limit_reached`（不带 Go 错误体的 429 = 中转限流，归 `rate_limited`）。
 *   额度用完的真实错误形态没测过（要耗光订阅额度），首次线上命中后收紧
 * - 自定义端点（`custom`）：只按通用口径（401 / 402 / 429 / 4xx）；另加 3xx 与平台拒连（SIGLA-1996）
 *
 * 上下文溢出（`context_overflow`，ADR-0242 §6，SIGLA-2006）按各家错误体判、不按状态码，排在所有状态码分支之前（OpenAI / DeepSeek 的溢出
 * 都是 400，不先判会落成 `model_unavailable`）：
 * - DeepSeek：400，`code` 同普通 400（`invalid_request_error`），只能按 message「maximum context length」（2026-11-06 实测，见
 *   `contextOverflowOf`）
 * - OpenAI：`code: context_length_exceeded`（官方错误码页未列，按 API 实际返回）
 * - Anthropic：`invalid_request_error` +「prompt is too long」（官方错误页未列，按 API 实际返回）
 * - OpenRouter https://openrouter.ai/docs/api-reference/errors（`metadata.error_type: context_length_exceeded`）
 * - Kimi https://platform.kimi.ai/docs/api/errors（`invalid_request_error` +「Input token length too long」）
 * - GLM https://docs.z.ai/api-reference/api-code（业务码 `1261` Prompt too long）
 * - 自定义端点：通用措辞
 *
 * `null` = 根本没拿到响应（网络 / 超时 / 中止）。返回值只是错误码：provider 错误体可能夹带用户内容，
 * 不往外传（SIGLA-1646 脱敏到错误码）。
 */
export function classifyProviderError(
  provider: ModelProvider,
  response: ProviderErrorResponse | null,
): ModelErrorCode {
  if (response === null) return "upstream_error";
  const { status } = response;
  if (provider === "custom") {
    // 出站不跟随重定向（`noRedirectFetch`），3xx 在这里按失败收（SIGLA-1987 §4）
    if (status >= 300 && status < 400) return "endpoint_redirected";
    // 平台拒连：IP 字面量 403 / 1003，解析不了或解析到内网 530 / 1016（SIGLA-1987 §4），DNS 在连接那一刻指向禁用地址 403 / 1002（rebinding，SIGLA-1996 FINDINGS §8）。只有自定义端点的地址由用户填
    if (CLOUDFLARE_BLOCKED_BODY.test(response.body ?? "")) return "endpoint_blocked";
  }
  const error = readErrorObject(response.body);
  if (isContextOverflow(provider, error)) return "context_overflow";

  if (provider === "opencode_go") return classifyOpencodeGo(status, error);
  if (status === 401) return "invalid_key";
  if (status === 402) return "out_of_credit";
  if (status === 429) {
    if (provider === "openai" && OPENAI_OUT_OF_CREDIT_CODES.has(error.code ?? error.type ?? ""))
      return "out_of_credit";
    if (provider === "kimi" && error.type === "exceeded_current_quota_error")
      return "out_of_credit";
    if (provider === "glm" && error.code === "1113") return "out_of_credit";
    if (provider === "glm" && GLM_CODING_PLAN_CODES.has(error.code ?? "")) return "coding_plan_key";
    return "rate_limited";
  }
  if (provider === "kimi" && status === 403 && error.type === "permission_denied_error")
    return "ip_restricted";
  if (provider === "anthropic" && status === 400 && ANTHROPIC_SPEND_LIMIT.test(error.message ?? ""))
    return "out_of_credit";
  // 403 = key 有效但无权访问该资源（Anthropic `permission_error` / OpenRouter 审核拒绝）：按模型不可用处理，
  // 不当失效 key——那会让所有者全部 Routine 停摆。
  if (status === 400 || status === 403 || status === 404 || status === 422)
    return "model_unavailable";
  return "upstream_error";
}

/**
 * OpenCode Go：套餐额度用完没有专属错误体（未实测），402 / 429 一并按套餐额度处理；其余走通用口径。
 * 例外：429 不带 Go 的 JSON 错误体（`{ error: { type, message } }`，FINDINGS §3 实测各错误都是这个形）= 不是 Go 回的——托管经平台中转时
 * 是中转 nginx 的限流页（每 token 约 20 rps，ADR-0312 §7），归 `rate_limited`，不与 Go 额度用完混淆。两者托管都切直连。
 */
function classifyOpencodeGo(status: number, error: ErrorFields): ModelErrorCode {
  if (status === 401) return "invalid_key";
  if (status === 429 && error.type === undefined && error.message === undefined)
    return "rate_limited";
  if (status === 402 || status === 429) return "plan_limit_reached";
  // 缺会话头是我方缺陷（不是用户选错了模型），运营要能看到：归 upstream_error，调用方对它告警
  if (error.type === "MissingSessionID") return "upstream_error";
  if (status === 400 || status === 403 || status === 404 || status === 422)
    return "model_unavailable";
  return "upstream_error";
}

/**
 * OpenCode 响应头里的请求 id（排障用，UUID，不含用户内容）。错误体里带 workspace id，不上屏、不进日志，所以排障只靠这个头
 *（ADR-0287 §9）。
 */
export function opencodeLogId(headers: Readonly<Record<string, string>>): string | null {
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() === "x-opencode-log-id") return value;
  }
  return null;
}

/** OpenAI 兼容口径的溢出措辞（DeepSeek 实测、OpenAI / OpenRouter / 多数 vLLM 系端点同句式）。 */
const MAX_CONTEXT_LENGTH = /maximum context length/i;
const ANTHROPIC_PROMPT_TOO_LONG = /prompt is too long/i;
const KIMI_TOKEN_LIMIT = /input token length too long|exceeded model token limit/i;
/** 自定义端点后面是什么都有可能：取几家的公共措辞。 */
const GENERIC_OVERFLOW = /maximum context length|context[_ ]length[_ ]exceeded|prompt is too long/i;

function isContextOverflow(provider: ModelProvider, error: ErrorFields): boolean {
  const message = error.message ?? "";
  switch (provider) {
    case "deepseek":
      return MAX_CONTEXT_LENGTH.test(message);
    case "openai":
      return error.code === "context_length_exceeded" || MAX_CONTEXT_LENGTH.test(message);
    case "anthropic":
      return error.type === "invalid_request_error" && ANTHROPIC_PROMPT_TOO_LONG.test(message);
    case "openrouter":
      return error.errorType === "context_length_exceeded" || MAX_CONTEXT_LENGTH.test(message);
    case "kimi":
      return KIMI_TOKEN_LIMIT.test(message);
    case "glm":
      return error.code === "1261";
    case "opencode_go":
      return MAX_CONTEXT_LENGTH.test(message);
    case "custom":
      return GENERIC_OVERFLOW.test(`${error.code ?? ""} ${error.type ?? ""} ${message}`);
  }
}

const OPENAI_OUT_OF_CREDIT_CODES: ReadonlySet<string> = new Set([
  "credit_balance_exhausted",
  "insufficient_quota",
]);

const CLOUDFLARE_BLOCKED_BODY = /^\s*error code: 10(02|03|16)\b/;

const GLM_CODING_PLAN_CODES: ReadonlySet<string> = new Set(["1309", "1311", "1315"]);

const ANTHROPIC_SPEND_LIMIT = /usage limit|spend limit|credit balance|billing/i;

interface ErrorFields {
  readonly code?: string | undefined;
  readonly type?: string | undefined;
  readonly message?: string | undefined;
  /** OpenRouter 的归一错误类型（`error.metadata.error_type`）。 */
  readonly errorType?: string | undefined;
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

/** `code` 统一成字符串比较：GLM 文档写成字符串，各家也有回数字的（如 OpenRouter 的 HTTP 码）。 */
function codeField(record: Record<string, unknown>): string | undefined {
  const value = record["code"];
  return typeof value === "number" ? String(value) : stringField(record, "code");
}

/** 各家的错误体都是 `{ error: { code?, type?, message? } }` 的某个子集；不是 JSON 就当空。 */
function readErrorObject(body: string | undefined): ErrorFields {
  if (body === undefined) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return {};
  }
  const inner = isRecord(parsed) && isRecord(parsed["error"]) ? parsed["error"] : {};
  return {
    code: codeField(inner),
    type: stringField(inner, "type"),
    message: stringField(inner, "message"),
    errorType: isRecord(inner["metadata"])
      ? stringField(inner["metadata"], "error_type")
      : undefined,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
