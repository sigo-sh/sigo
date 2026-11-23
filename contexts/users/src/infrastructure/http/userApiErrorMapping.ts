import { ContractResponseError } from "@sigla/contract-kit";

import {
  allowlistedUserApiServerCode,
  UserApiError,
  type UserApiErrorKind,
} from "../../domain/userApiError";

// 第一方用户 API 的错误归一（userApi / computerApi 共用）：只带状态码、allowlist 业务码与可解析的重试时间，
// 不把原始响应或任意 `error` 文本向上带。

/** ky 的 `HTTPError` 在多个版本间不是同一个类（ADR 复用的既有教训），故按形状取状态码。 */
function httpStatusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("response" in error)) return undefined;
  const response = (error as { readonly response?: unknown }).response;
  if (typeof response !== "object" || response === null || !("status" in response))
    return undefined;
  const status = (response as { readonly status?: unknown }).status;
  return typeof status === "number" ? status : undefined;
}

export async function mapUserApiError(error: unknown): Promise<UserApiError> {
  if (error instanceof UserApiError) return error;
  // 响应不合契约（`@sigla/users/contract` 的 schema 宽松解析仍失败）：同手写解码的 `malformed`，不写入任何状态。
  if (error instanceof ContractResponseError) return new UserApiError("malformed");
  const status = httpStatusOf(error);
  if (status === undefined) return new UserApiError("network");
  const kind: UserApiErrorKind =
    status === 401
      ? "unauthorized"
      : status === 429
        ? "rate-limited"
        : status === 404
          ? "not-found"
          : status === 408
            ? "network"
            : status === 503
              ? "unavailable"
              : status >= 500
                ? "server"
                : status >= 400
                  ? "validation"
                  : "unknown";
  const body = await readErrorBody(error);
  const retryAfter = status === 429 ? readRetryAfter(error) : {};
  return new UserApiError(kind, {
    status,
    ...(body.serverCode === undefined ? {} : { serverCode: body.serverCode }),
    ...(body.retryAt === undefined ? {} : { retryAt: body.retryAt }),
    ...(retryAfter.retryAfterSeconds === undefined
      ? {}
      : { retryAfterSeconds: retryAfter.retryAfterSeconds }),
    ...(retryAfter.retryAt === undefined ? {} : { retryAt: retryAfter.retryAt }),
  });
}

/**
 * 只取 allowlist 业务码与**可解析的** ISO retryAt；解析失败 / 非 JSON / 恶意字符串一律丢弃，
 * 绝不把原始响应或任意 `error` 文本向上带。
 */
async function readErrorBody(error: unknown): Promise<{
  readonly serverCode?: ReturnType<typeof allowlistedUserApiServerCode>;
  readonly retryAt?: string;
}> {
  if (typeof error !== "object" || error === null || !("response" in error)) return {};
  const response = (error as { readonly response?: unknown }).response;
  if (typeof response !== "object" || response === null || !("json" in response)) return {};
  try {
    const value = await (response as { json: () => Promise<unknown> }).json();
    if (typeof value !== "object" || value === null) return {};
    const body = value as Record<string, unknown>;
    const serverCode = allowlistedUserApiServerCode(body["error"]);
    const retryAt = isoOf(body["retryAt"]);
    return {
      ...(serverCode === undefined ? {} : { serverCode }),
      ...(retryAt === undefined ? {} : { retryAt }),
    };
  } catch {
    return {};
  }
}

/** 只解析 429 的 `Retry-After`：整数秒（上限 24h）或 HTTP 日期；其余一律忽略。 */
function readRetryAfter(error: unknown): {
  readonly retryAfterSeconds?: number;
  readonly retryAt?: string;
} {
  const raw = headerOf(error, "Retry-After")?.trim();
  if (raw === undefined || raw.length === 0 || raw.length > 64) return {};
  if (/^\d{1,6}$/.test(raw)) {
    const seconds = Number(raw);
    return seconds <= 86_400 ? { retryAfterSeconds: seconds } : {};
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? { retryAt: new Date(parsed).toISOString() } : {};
}

function headerOf(error: unknown, name: string): string | undefined {
  if (typeof error !== "object" || error === null || !("response" in error)) return undefined;
  const response = (error as { readonly response?: unknown }).response;
  if (typeof response !== "object" || response === null || !("headers" in response))
    return undefined;
  const headers = (response as { readonly headers?: unknown }).headers;
  if (typeof headers !== "object" || headers === null || !("get" in headers)) return undefined;
  const value = (headers as { get: (key: string) => string | null }).get(name);
  return typeof value === "string" ? value : undefined;
}

/** 只接受能解析的时间，并归一成 ISO；无效 / 非字符串 → undefined。 */
function isoOf(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
}
