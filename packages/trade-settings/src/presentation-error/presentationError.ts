// 安全错误投影契约（SIGLA-336 立于 web 壳，SIGLA-501 提炼为两壳共享）——**React-free、平台中立**。
//
// 落在 `@sigla/trade-settings` 而非 shared-kernel：本投影的唯一开关是本包已拥有的 `displayVerboseErrors`
// 偏好，投影规则（allowlist / 净化 / 限长）就是该字段的语义本身；把二者拆到两个包会让「偏好」与「偏好
// 意味着什么」分家，而 shared-kernel 的职责是 HL SDK / transport / Money / 协议 VO，不承载展示契约。
//
// 🔒 安全不变量：`summary` 恒非空且由壳提供（已本地化、可行动）；`detail` 只可能是下面闭合 allowlist 里的
// **常量**——原始 cause 只用于查表命中，永不透传。故 signature / signed payload / Authorization / token /
// private key / headers / 完整 request·response body / 地址 / 任意自由文本都不可能进入 UI，
// unknown 与 non-Error 也不会被 stringify。detail 是技术原因（非业务文案），刻意不进 i18n catalog：
// 它是稳定的诊断令牌，两壳逐字一致，翻译反而会削弱可搜索性。
const MAX_DETAIL_LENGTH = 240;
const SAFE_TECHNICAL_CAUSES = new Map<string, string>([
  ["bridge transaction reverted", "Bridge transaction reverted"],
  ["chain switch failed", "Chain switch failed"],
  ["connection closed", "Connection closed"],
  ["connection timed out", "Connection timed out"],
  ["network request failed", "Network request failed"],
  ["network unavailable", "Network unavailable"],
  ["provider unavailable", "Provider unavailable"],
  ["request timed out", "Request timed out"],
  ["rpc endpoint unavailable", "RPC endpoint unavailable"],
  ["rpc unavailable", "RPC unavailable"],
  ["socket closed", "Socket closed"],
  ["transaction reverted", "Transaction reverted"],
  ["unrecognized chain", "Unrecognized chain"],
  ["user rejected the request", "User rejected the request"],
  ["user rejected the request.", "User rejected the request."],
  ["wallet unavailable", "Wallet unavailable"],
]);

export interface PresentationError {
  readonly summary: string;
  readonly detail?: string;
}

interface ProjectPresentationErrorInput {
  readonly summary: string;
  readonly cause: unknown;
  readonly displayVerboseErrors: boolean;
}

function readTechnicalCause(cause: unknown): string | null {
  let current = cause;
  let detail: string | null = null;
  const visited = new Set<Error>();

  for (let depth = 0; depth < 5; depth += 1) {
    if (typeof current === "string") {
      return current.trim() || detail;
    }
    if (!(current instanceof Error) || visited.has(current)) break;

    visited.add(current);
    if (current.message.trim()) detail = current.message.trim();
    current = current.cause;
  }

  return detail;
}

function sanitizeTechnicalCause(cause: unknown): string | null {
  const rawCause = readTechnicalCause(cause);
  if (rawCause === null) return null;

  const normalized = rawCause.replace(/\s+/g, " ").trim().toLowerCase();
  const sanitized = SAFE_TECHNICAL_CAUSES.get(normalized);

  if (sanitized === undefined) return null;
  if (sanitized.length <= MAX_DETAIL_LENGTH) return sanitized;
  return `${sanitized.slice(0, MAX_DETAIL_LENGTH - 1).trimEnd()}…`;
}

export function projectPresentationError({
  summary,
  cause,
  displayVerboseErrors,
}: ProjectPresentationErrorInput): PresentationError {
  if (!displayVerboseErrors) return { summary };

  const detail = sanitizeTechnicalCause(cause);
  if (detail === null || detail === summary) return { summary };
  return { summary, detail };
}
