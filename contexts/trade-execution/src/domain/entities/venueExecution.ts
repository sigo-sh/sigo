import type { ToolNetwork } from "@sigla/agent-tooling";

// 执行账本（ADR-0218 §6，语义同 ADR-0215「带身份的尝试」）：一行一次 venue 写尝试，key = venue 客户端单号（HL cloid）。批量下单
// 一个 action 里每笔各一行（`leg`），各自推进、各自结案（ADR-0260 §3）。
//
//   pending ──submit──▶ submitted ──settle──▶ settled
//      │                          └──unresolve──▶ unresolved
//      └──settle（确定没发出：签名 / 本地校验失败）──▶ settled
//
// `submitted` 在发出**前一刻**置位：之后任何结局（含进程被驱逐）都可能已上链，故只能按单号回读、永不重发；`pending` 才能
// 确定没发出。回读不到即 `unresolved`（提示用户核实，不重发）。状态只由本文件的 `nextExecution` 推进。

export const VENUE_EXECUTION_STATUSES = ["pending", "submitted", "settled", "unresolved"] as const;
export type VenueExecutionStatus = (typeof VENUE_EXECUTION_STATUSES)[number];

export interface VenueExecution {
  readonly clientOrderId: string;
  readonly approvalId: string;
  /** 该审批里的第几笔（0 起）：单笔写恒 0；批量下单每笔一行（SIGLA-2209，ADR-0260 §3）。 */
  readonly leg: number;
  /** 发起它的 bot；策略部署来源的写没有 bot（SIGLA-2041），为 null、改记 `deploymentId`。 */
  readonly botId: string | null;
  /** 策略部署来源时发起它的 strategy 实盘部署；bot 来源为 null。与 `botId` 至少有一个。 */
  readonly deploymentId: string | null;
  readonly venue: string;
  readonly network: ToolNetwork;
  readonly account: string;
  readonly status: VenueExecutionStatus;
  /** 发出去的 wire 内容（审计 / 回读用，不含签名）。 */
  readonly request: unknown;
  /** settled / unresolved 的结论（执行结果形状）。 */
  readonly outcome: unknown;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** 置 submitted 的那一刻（ISO）；没发出过为 null。交易用量（action 预算）按它计。 */
  readonly submittedAt: string | null;
}

export type VenueExecutionEvent = "submit" | "settle" | "unresolve";

/** 非法迁移回 null（调用方按「已被别处推进」处理）。 */
export function nextExecution(
  from: VenueExecutionStatus,
  event: VenueExecutionEvent,
): VenueExecutionStatus | null {
  switch (event) {
    case "submit":
      return from === "pending" ? "submitted" : null;
    case "settle":
      return from === "pending" || from === "submitted" ? "settled" : null;
    case "unresolve":
      return from === "submitted" ? "unresolved" : null;
  }
}

/**
 * approvalId（批量下单再加序号）→ HL cloid（128 位 hex）：SHA-256 截前 16 字节、最高位置 1。确定性派生让重启后能按单号回读；最高位置 1 保证数值
 * > 2^53——SDK `orderStatus` 会把 ≤ 2^53 的 hex 当 oid 发出、查到别人的单。
 * 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order（cloid：128 bit hex）
 */
export async function hlCloidOf(
  approvalId: string,
  leg: number | null = null,
): Promise<`0x${string}`> {
  // 批量下单（ADR-0260 §3）：每笔 = approvalId + 序号派生；单笔写不带序号（与存量账本的单号一致）
  const seed =
    leg === null ? `sigla-bot:cloid:${approvalId}` : `sigla-bot:cloid:${approvalId}:${leg}`;
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed)),
  ).slice(0, 16);
  digest[0] = (digest[0] ?? 0) | 0x80;
  return `0x${[...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
