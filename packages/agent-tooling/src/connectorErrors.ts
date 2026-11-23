import { ZodError } from "zod";

// venue / 账户层 tool 的错误码（ADR-0219 §5）：公共封闭码 + venue 自己声明的追加码，venue 不能重定义公共码。失败形状
// `{ error, message }` 作为 tool **结果**回给模型（不中断本轮，同网页类 tool），错误码另落 `run_tool_calls.error_code`。

export const COMMON_TOOL_ERROR_CODES = [
  "unknown_instrument",
  "invalid_input",
  "connector_rate_limited",
  "connector_unavailable",
  "internal",
] as const;
export type CommonToolErrorCode = (typeof COMMON_TOOL_ERROR_CODES)[number];

/** venue 的错误码全集 = 公共码 + 追加码；追加码撞公共码即抛（装配期失败）。 */
export function connectorErrorCodes<const T extends readonly string[]>(
  venueCodes: T,
): readonly [...typeof COMMON_TOOL_ERROR_CODES, ...T] {
  const common: ReadonlySet<string> = new Set(COMMON_TOOL_ERROR_CODES);
  const clash = venueCodes.find((code) => common.has(code));
  if (clash !== undefined)
    throw new Error(`venue error code "${clash}" would redefine a common code`);
  return [...COMMON_TOOL_ERROR_CODES, ...venueCodes];
}

export interface ConnectorToolFailure<C extends string = string> {
  readonly error: C;
  readonly message: string;
}

/** 用例层主动抛出的结构化失败：码 + 一句给模型的英文说明（不含上游原文 / 地址）。 */
export class ConnectorToolError<C extends string = CommonToolErrorCode> extends Error {
  readonly code: C;

  constructor(code: C, message: string) {
    super(message);
    this.name = "ConnectorToolError";
    this.code = code;
  }
}

/** 任意失败 → 回给模型的结构化结果。上游原文（可能带地址）不进消息。 */
export function toConnectorToolFailure(error: unknown, venueLabel: string): ConnectorToolFailure {
  if (error instanceof ConnectorToolError) {
    const known = error as ConnectorToolError<string>;
    return { error: known.code, message: known.message };
  }
  if (error instanceof ZodError) {
    return { error: "internal", message: `the ${venueLabel} response could not be read` };
  }
  // 其余一律按 venue 读失败：fetch 网络错误本身就是 TypeError，按异常类型分不出「我方缺陷」与「上游断连」。
  const text = error instanceof Error ? error.message : String(error);
  if (/\b429\b/.test(text)) {
    return {
      error: "connector_rate_limited",
      message: `${venueLabel} is rate limiting requests; try again shortly`,
    };
  }
  return { error: "connector_unavailable", message: `${venueLabel} read failed` };
}

/**
 * 外部服务 connector 的错误码（ADR-0288 §11 / ADR-0289 §5–§7）：公共码 + 连接两码。`connection_unavailable` = 连接待重新授权 /
 * 已断开，tool 照常暴露、调用回它，模型据此告诉所有者去「连接」页；`connection_needs_scope` = 授予的 scope 不够本 tool，不发请求。
 */
export const SERVICE_CONNECTOR_ERROR_CODES = connectorErrorCodes([
  "connection_unavailable",
  "connection_needs_scope",
  // 每所有者每 connector 每 UTC 日调用上限（ADR-0298 §2，SIGLA-2398）：作为 tool 结果回给模型，不让 Run 失败
  "connector_daily_limit",
  // 自加 MCP（ADR-0293 §4，SIGLA-2405）：server 改了这个 tool，所有者复核前不可用（不发请求）
  "mcp_tool_changed",
] as const);
export type ServiceConnectorErrorCode = (typeof SERVICE_CONNECTOR_ERROR_CODES)[number];
