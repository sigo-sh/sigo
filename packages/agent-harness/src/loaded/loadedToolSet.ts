import { LOADED_TOKEN_LIMIT, LOADED_TOOL_LIMIT } from "@sigla/agent-tooling";

// 已加载集的限额与 LRU（ADR-0294 §6）：每个 bot 一份，聊天与 Routine 共用；至多 30 个 tool 且定义合计 ≤ 12k token。加载会超限时，
// 淘汰最久未用的——按最后一次调用，没调用过的按加载时间；本 Run 调用过的不淘汰，本次刚加载的也不淘汰。纯计算，落盘与审计归调用方。

export interface LoadedToolEntry {
  readonly tool: string;
  /** ISO 时间（同一格式，按字典序即时间序）。 */
  readonly loadedAt: string;
  readonly lastUsedAt: string | null;
}

export interface LoadedToolLimits {
  readonly tools: number;
  readonly tokens: number;
}

export const DEFAULT_LOADED_TOOL_LIMITS: LoadedToolLimits = {
  tools: LOADED_TOOL_LIMIT,
  tokens: LOADED_TOKEN_LIMIT,
};

export interface LoadedToolAdmission {
  /** 新进已加载集的（按请求序；已在集里的不算）。 */
  readonly admitted: readonly string[];
  /** 为腾地方被淘汰的（按淘汰序）。 */
  readonly evicted: readonly LoadedToolEntry[];
  /** 腾不出地方、没能加载的：能淘汰的全淘汰了也放不下（剩下的全是本 Run 调用过或本次刚加载的）。 */
  readonly rejected: readonly string[];
}

export function admitLoadedTools(input: {
  readonly current: readonly LoadedToolEntry[];
  readonly incoming: readonly string[];
  /** 本 Run 调用过的 tool：不淘汰。 */
  readonly protectedTools: ReadonlySet<string>;
  readonly tokensOf: (tool: string) => number;
  readonly now: string;
  readonly limits?: LoadedToolLimits;
}): LoadedToolAdmission {
  const limits = input.limits ?? DEFAULT_LOADED_TOOL_LIMITS;
  const set = [...input.current];
  const admitted: string[] = [];
  const evicted: LoadedToolEntry[] = [];
  const rejected: string[] = [];
  const keep = new Set(input.protectedTools);
  const overLimit = (entries: readonly LoadedToolEntry[]) =>
    entries.length > limits.tools ||
    entries.reduce((sum, entry) => sum + input.tokensOf(entry.tool), 0) > limits.tokens;

  for (const tool of input.incoming) {
    if (set.some((entry) => entry.tool === tool)) continue;
    const entry: LoadedToolEntry = { tool, loadedAt: input.now, lastUsedAt: null };
    // 把能淘汰的全淘汰了也放不下 → 不加载，也不白淘汰别的。
    if (overLimit([...set.filter((loaded) => keep.has(loaded.tool)), entry])) {
      rejected.push(tool);
      continue;
    }
    set.push(entry);
    keep.add(tool);
    admitted.push(tool);
    while (overLimit(set)) {
      const victim = leastRecentlyUsed(set.filter((loaded) => !keep.has(loaded.tool)));
      if (victim === null) break;
      set.splice(set.indexOf(victim), 1);
      evicted.push(victim);
    }
  }
  return { admitted, evicted, rejected };
}

/** 最后一次调用最早的（没调用过的按加载时间）；同刻按集里先后。 */
function leastRecentlyUsed(candidates: readonly LoadedToolEntry[]): LoadedToolEntry | null {
  let victim: LoadedToolEntry | null = null;
  for (const entry of candidates) {
    if (victim === null || recency(entry) < recency(victim)) victim = entry;
  }
  return victim;
}

function recency(entry: LoadedToolEntry): string {
  return entry.lastUsedAt ?? entry.loadedAt;
}
