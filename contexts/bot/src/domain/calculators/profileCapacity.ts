import { estimateTokens } from "@sigla/agent-tooling";

import { PROFILE_MAX_ENTRIES, PROFILE_MAX_TOKENS } from "../entities/bot";

// 画像额度（ADR-0242 §13，SIGLA-2022）：在效条目 ≤ 50 条，且正文合计 ≤ 3.5K token（CJK 估算）。两个上限同时生效，bot 写与用户手动写
// 同一口径。写满不淘汰：新增被拒，替换后没超额度仍可替换。给客户端的只有「已用 %」= 两个上限里占得较多的那个。

export interface ProfileUsage {
  readonly entries: number;
  readonly tokens: number;
}

/** 在效条目正文 → 用量。 */
export function profileUsageOf(bodies: readonly string[]): ProfileUsage {
  return {
    entries: bodies.length,
    tokens: bodies.reduce((sum, body) => sum + estimateTokens(body), 0),
  };
}

/** 两个上限都没超。 */
export function withinProfileLimits(usage: ProfileUsage): boolean {
  return usage.entries <= PROFILE_MAX_ENTRIES && usage.tokens <= PROFILE_MAX_TOKENS;
}

/**
 * 写入之后的用量是否仍在上限内：`removed` = 这次写入让它失效的条目正文（替换掉的旧条目），`added` = 新增的正文。
 * 只看写入之后：替换在写满时也能做，只要换完不超。
 */
export function profileWriteFits(
  activeBodies: readonly string[],
  change: { readonly added: readonly string[]; readonly removed: readonly string[] },
): boolean {
  const remaining = [...activeBodies];
  for (const body of change.removed) {
    const index = remaining.indexOf(body);
    if (index >= 0) remaining.splice(index, 1);
  }
  return withinProfileLimits(profileUsageOf([...remaining, ...change.added]));
}

/** 整数百分比，向上取整（只有真满了才到 100）。计数都是非负整数。 */
function percentCeil(used: number, limit: number): number {
  return Math.trunc((used * 100 + limit - 1) / limit);
}

/** 已用 %（0–100 整数）：条数与 token 两个上限里占得较多的那个。 */
export function profileUsedPercent(usage: ProfileUsage): number {
  return Math.min(
    100,
    Math.max(
      percentCeil(usage.entries, PROFILE_MAX_ENTRIES),
      percentCeil(usage.tokens, PROFILE_MAX_TOKENS),
    ),
  );
}
