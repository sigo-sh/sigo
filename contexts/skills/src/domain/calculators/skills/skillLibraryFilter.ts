// 库页的状态过滤（ADR-0307 §3 库页，SIGLA-2479）：所有者 skill 与官方条目同一份口径，两壳共用。纯函数、零运行时依赖。

/** 库页的状态过滤项（两壳同序）。 */
export const SKILL_LIBRARY_FILTERS = ["all", "on", "off", "unverified", "stale"] as const;
export type SkillLibraryFilter = (typeof SKILL_LIBRARY_FILTERS)[number];

/** 多久没被加载算「久未使用」。 */
export const SKILL_STALE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

/** 久未使用：最近一次加载（没加载过按创建时刻）距今超过 {@link SKILL_STALE_AFTER_MS}。 */
export function skillIsStale(
  item: { readonly lastLoadedAt: string | null; readonly createdAt: string },
  nowMs: number,
): boolean {
  return nowMs - Date.parse(item.lastLoadedAt ?? item.createdAt) > SKILL_STALE_AFTER_MS;
}

/** 一条库项是否落在某个过滤项里。官方条目不带 `trust`：恒可信（不进「未验证」）。 */
export function skillMatchesLibraryFilter(
  item: {
    readonly enabled: boolean;
    readonly trust?: "trusted" | "untrusted";
    readonly lastLoadedAt: string | null;
    readonly createdAt: string;
  },
  filter: SkillLibraryFilter,
  nowMs: number,
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "on":
      return item.enabled;
    case "off":
      return !item.enabled;
    case "unverified":
      return item.trust === "untrusted";
    case "stale":
      return skillIsStale(item, nowMs);
  }
}
