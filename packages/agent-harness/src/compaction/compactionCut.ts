// 压缩切点（ADR-0242 §6，不变量 1–3，SIGLA-2010）：只看热尾路径每行的估算，决定搬到哪一行。何时触发、摘要、搬家归核心的
// `CompactionOrchestrator`；压缩记录、约束账本、摘要校验是线程内容的领域规则，留核心（ADR-0327 §1）。

/** 软压缩预计腾出不足这么多时跳过，等到硬上限（ADR-0242 §6）。 */
export const SOFT_COMPACTION_MIN_FREED_TOKENS = 8_000;

export interface CompactionPathRow {
  readonly id: string;
  readonly role: string;
  /** 这一行的 CJK 估算。 */
  readonly tokens: number;
}

export interface CompactionCut {
  /** 搬进归档的最后一行（含），同压缩记录的 `cut_message_id`。 */
  readonly throughMessageId: string;
  readonly movedRows: number;
  /** 搬走的行的估算合计（预计腾出）。 */
  readonly movedTokens: number;
}

/**
 * 压缩切点（ADR-0242 §6，不变量 1–3）：搬走热尾最前面一段，让剩下的估算不超过尾部预算。
 *
 * - 只切在整轮边界：边界行（搬完后热尾的第一行）是 user 行；
 * - 至少保留最近一整轮：已结算部分最后一个 user 行及之后不搬，在跑 Run 的行更不搬；最近一轮本身超预算时整轮保留。
 *
 * 没有行数下限（SIGLA-2069）：一行装着整个 Run 的 tool 输出，按行数兜底会让热尾本身超过硬上限、压缩切不动。尾部预算和上面两条
 * 冲突时这两条优先（宁可多留）。没有可切的 → null。`path` 根 → 叶。
 */
export function planCompactionCut(
  path: readonly CompactionPathRow[],
  input: {
    readonly runningFirstMessageIds: readonly string[];
    readonly tailTokens: number;
  },
): CompactionCut | null {
  const running = new Set(input.runningFirstMessageIds);
  const firstRunning = path.findIndex((row) => running.has(row.id));
  const settledEnd = firstRunning === -1 ? path.length : firstRunning;
  let latestRound = -1;
  for (let index = settledEnd - 1; index >= 0; index -= 1) {
    if (path[index]?.role === "user") {
      latestRound = index;
      break;
    }
  }
  // 边界的上界：最近一整轮的起点
  if (latestRound < 1) return null;
  // suffix[i] = path[i..] 的估算合计
  const suffix = Array.from<number>({ length: path.length + 1 }).fill(0);
  for (let index = path.length - 1; index >= 0; index -= 1) {
    suffix[index] = (suffix[index + 1] ?? 0) + (path[index]?.tokens ?? 0);
  }
  let boundary = -1;
  for (let index = 1; index <= latestRound; index += 1) {
    if (path[index]?.role !== "user") continue;
    boundary = index;
    if ((suffix[index] ?? 0) <= input.tailTokens) break;
  }
  if (boundary === -1) return null;
  const through = path[boundary - 1];
  if (through === undefined) return null;
  return {
    throughMessageId: through.id,
    movedRows: boundary,
    movedTokens: (suffix[0] ?? 0) - (suffix[boundary] ?? 0),
  };
}
