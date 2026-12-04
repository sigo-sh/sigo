import { CoreIdentityChangedError, CoreRpcError, CoreSessionError } from "@sigo/hc-rpc";

import type {
  CoreLogEntry,
  CoreLogKind,
  CoreLogOutcome,
  CoreLogScope,
  CoreLogStage,
} from "../contract.ts";

// 结构化连接诊断日志（SIGO-257；DeskStateCoreLost 画板「查看连接日志」）：
// 留在内存里，最多 MAX_ENTRIES 条；严格执行字段白名单与脱敏，绝不记录凭据、token、终端输出或用户输入字节。

const MAX_ENTRIES = 200;
const MAX_SOCKET_LENGTH = 256;
const SAFE_CODE_PATTERN = /^[a-z0-9_.-]{1,64}$/i;
const SENSITIVE_PATTERN = /(bearer|token|secret|password|cookie|authorization|private[_-]?key)/i;

export interface CoreLogRecordInput {
  readonly kind: CoreLogKind;
  readonly scope: CoreLogScope;
  readonly stage: CoreLogStage;
  readonly code: string;
  readonly outcome: CoreLogOutcome;
  readonly sockets?: readonly string[];
  readonly durationMs?: number;
  readonly attempt?: number;
  readonly generation?: number;
  readonly terminals?: number;
}

function sanitizeCode(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || !SAFE_CODE_PATTERN.test(trimmed) || SENSITIVE_PATTERN.test(trimmed)) {
    return "unknown_error";
  }
  return trimmed.slice(0, 64);
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function sanitizeSocket(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  // 去掉任何查询串、片段或空白后的附加内容，避免意外夹带 token 或参数。
  const cleaned = trimmed.split(/[?#\s]/, 1)[0] ?? "";
  if (!cleaned || SENSITIVE_PATTERN.test(cleaned) || hasControlChar(cleaned)) {
    return "<redacted>";
  }
  return cleaned.length > MAX_SOCKET_LENGTH ? cleaned.slice(0, MAX_SOCKET_LENGTH) : cleaned;
}

function sanitizeSockets(sockets: readonly string[] | undefined): string[] {
  if (!sockets?.length) return [];
  const result: string[] = [];
  for (const item of sockets) {
    const safe = sanitizeSocket(item);
    if (safe) result.push(safe);
  }
  return result;
}

function sanitizeInt(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  return Math.max(0, Math.round(value));
}

function extractSafeError(error: unknown): {
  stage: CoreLogStage;
  code: string;
  durationMs?: number;
} {
  if (error instanceof CoreIdentityChangedError) {
    return { stage: "identity", code: "identity_changed" };
  }
  if (error instanceof CoreSessionError) {
    const stage: CoreLogStage = error.stage === "stream" ? "close" : error.stage;
    const durationMs = sanitizeInt(error.durationMs);
    return {
      stage,
      code: sanitizeCode(error.code),
      ...(durationMs !== undefined && { durationMs }),
    };
  }
  if (error instanceof CoreRpcError) {
    const code = typeof error.kind === "string" ? sanitizeCode(error.kind) : "rpc_error";
    return { stage: "rpc", code };
  }
  if (typeof error === "object" && error !== null && "code" in error) {
    const rawCode = error.code;
    if (typeof rawCode === "string" && SAFE_CODE_PATTERN.test(rawCode)) {
      return { stage: "connect", code: sanitizeCode(rawCode) };
    }
  }
  // 绝不读取未知错误的 message，防止底层错误意外夹带凭据、终端输出或用户输入。
  return { stage: "connect", code: "unknown_error" };
}

/** 仅保留脱敏后的结构化目标标识（socket 路径），阶段/错误码/重试次数/耗时交由客户端壳按结构化字段格式化展示。 */
function formatSafeTargetDetail(sockets: readonly string[]): string {
  if (!sockets.length) return "";
  const joined = sockets.join(", ");
  return joined.length > 512 ? joined.slice(0, 512) : joined;
}

export class CoreLog {
  readonly #entries: CoreLogEntry[] = [];
  readonly #now: () => number;
  #hadFailure = false;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** 记录结构化连接诊断事件（严格白名单字段，绝不写入任意文本或敏感数据）。 */
  record(input: CoreLogRecordInput): void {
    const sockets = sanitizeSockets(input.sockets);
    const code = sanitizeCode(input.code);
    const durationMs = sanitizeInt(input.durationMs);
    const attempt = sanitizeInt(input.attempt);
    const generation = sanitizeInt(input.generation);

    if (input.kind === "unreachable" || input.kind === "reconnecting") {
      this.#hadFailure = true;
    } else if (input.kind === "connected") {
      this.#hadFailure = false;
    }

    const detail = formatSafeTargetDetail(sockets);

    const last = this.#entries.at(-1);
    if (
      last &&
      last.kind === input.kind &&
      last.scope === input.scope &&
      last.stage === input.stage &&
      last.code === code &&
      last.outcome === input.outcome &&
      last.attempt === attempt &&
      last.detail === detail
    ) {
      return;
    }

    const entry: CoreLogEntry = {
      at: this.#now(),
      kind: input.kind,
      detail,
      scope: input.scope,
      stage: input.stage,
      code,
      outcome: input.outcome,
      ...(durationMs !== undefined && { durationMs }),
      ...(attempt !== undefined && { attempt }),
      ...(generation !== undefined && { generation }),
    };

    this.#entries.push(entry);
    if (this.#entries.length > MAX_ENTRIES) {
      this.#entries.splice(0, this.#entries.length - MAX_ENTRIES);
    }
  }

  /** 读到目录：只在从断开（或刚启动）变为连上时记一条，写明连的是哪些 socket。 */
  connected(sockets: readonly string[], terminals: number): void {
    if (this.#entries.at(-1)?.kind === "connected") return;
    this.record({
      kind: "connected",
      scope: "local_core",
      stage: "rpc",
      code: "ok",
      outcome: this.#hadFailure ? "recovered" : "ok",
      sockets,
      terminals,
    });
  }

  /** 读目录失败：只提取类型化阶段与稳定错误码，绝不把未知错误消息写进日志。 */
  unreachable(sockets: readonly string[], error: unknown): void {
    const safe = sockets.length
      ? extractSafeError(error)
      : { stage: "connect" as const, code: "no_socket" };
    this.record({
      kind: "unreachable",
      scope: "local_core",
      stage: safe.stage,
      code: safe.code,
      outcome: safe.stage === "identity" ? "identity_changed" : "failed",
      sockets,
      ...(safe.durationMs !== undefined && { durationMs: safe.durationMs }),
    });
  }

  selected(socket: string): void {
    this.record({
      kind: "selected",
      scope: "local_core",
      stage: "select",
      code: "selected",
      outcome: "selected",
      sockets: [socket],
    });
  }

  entries(): CoreLogEntry[] {
    return [...this.#entries];
  }
}
