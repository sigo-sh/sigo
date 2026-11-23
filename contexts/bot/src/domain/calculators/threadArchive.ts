/**
 * 冷归档的切点（ADR-0242 §1，不变量 1–3；SIGLA-2009）。压缩时把热尾路径最前面一段（已结算 Run 的整轮）搬进归档 session，
 * 这里只判切在哪、能不能切，不碰存储。
 *
 * - **边界**：搬完后热尾的第一行（`boundaryId`）必须是 user 行。user 行恒是一个 Run 的起点（聊天的用户消息 / Routine 的输入
 *   消息），所以切点落在 Run 边界、不会把一轮从中间劈开。
 * - **在跑 Run**：它的首行（`runs.first_message_id`）及之后的行不能搬。违反时 Think 续写从断开的父链读上下文，Run 仍记
 *   `succeeded`、线程只剩 1 行，且不报错（SIGLA-1981 V1.e）。待审批不算在跑：发起它的 Run 已结束，不挡切点（不变量 2）。
 * - **最近一整轮**：路径上最后一个 user 行及之后不搬，叶子永远在热尾里。聊天 Run 的行在首次 beforeTurn 才补建，落盘到建行之间
 *   `runs` 里看不到它；那条用户行恒是路径上最后一个 user 行，这条规则把它挡在切点之后（不变量 1、3）。
 * - **没有行数下限**：热尾只按 token 预算切。历史入口不靠热尾留出第 51 条：`hasOlder` = 热尾超过 50 条或冷归档非空（SIGLA-2069，
 *   取代 SIGLA-1981 V3.c 的 51 行下限——一行装着整个 Run 的 tool 输出，51 行本身就能超过硬上限）。
 */

export interface ArchivePathRow {
  readonly id: string;
  readonly role: string;
}

export type ArchiveCutRejection =
  "not_in_hot_path" | "not_run_boundary" | "cut_in_running_run" | "cuts_latest_round";

export type ArchiveCutPlan =
  | { readonly ok: true; readonly moveIds: readonly string[]; readonly boundaryId: string }
  | { readonly ok: false; readonly reason: ArchiveCutRejection };

/**
 * 校验一个给定切点：`throughMessageId` 是要搬进归档的最后一行（含，同压缩记录的 `cut_message_id`）。`path` 是热尾的当前路径，
 * 根 → 叶。不合法就拒，不往回挪：摘要覆盖的范围必须和搬走的行一一对应。
 */
export function planArchiveCut(
  path: readonly ArchivePathRow[],
  input: {
    readonly throughMessageId: string;
    readonly runningFirstMessageIds: readonly string[];
  },
): ArchiveCutPlan {
  const through = path.findIndex((row) => row.id === input.throughMessageId);
  if (through === -1) return { ok: false, reason: "not_in_hot_path" };
  const boundary = through + 1;
  const firstRunning = firstRunningIndex(path, input.runningFirstMessageIds);
  if (firstRunning !== null && firstRunning < boundary) {
    return { ok: false, reason: "cut_in_running_run" };
  }
  if (boundary > latestRoundStart(path)) return { ok: false, reason: "cuts_latest_round" };
  const boundaryRow = path[boundary];
  if (boundaryRow?.role !== "user") return { ok: false, reason: "not_run_boundary" };
  return {
    ok: true,
    moveIds: path.slice(0, boundary).map((row) => row.id),
    boundaryId: boundaryRow.id,
  };
}

/** 守住同样约束时最远能切到哪一行（含）；没有可切的 → null。 */
export function furthestArchiveCut(
  path: readonly ArchivePathRow[],
  runningFirstMessageIds: readonly string[],
): string | null {
  const firstRunning = firstRunningIndex(path, runningFirstMessageIds);
  let boundary = Math.min(latestRoundStart(path), firstRunning ?? path.length);
  while (boundary > 0 && path[boundary]?.role !== "user") boundary -= 1;
  return boundary > 0 ? (path[boundary - 1]?.id ?? null) : null;
}

/** 路径上最后一个 user 行的下标（最近一整轮的起点）；没有 user 行 → -1。 */
function latestRoundStart(path: readonly ArchivePathRow[]): number {
  return path.findLastIndex((row) => row.role === "user");
}

function firstRunningIndex(
  path: readonly ArchivePathRow[],
  runningFirstMessageIds: readonly string[],
): number | null {
  const running = new Set(runningFirstMessageIds);
  const at = path.findIndex((row) => running.has(row.id));
  return at === -1 ? null : at;
}
