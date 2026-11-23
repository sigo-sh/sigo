// 防突袭（ADR-0282 §2，SIGLA-2303）：群级开关，moderator 及以上可开、默认 30 分钟。
// 群 DO 看到加入速率超过阈值（1 分钟 ≥ N 人且为前 1 小时均值的 M 倍）自动开启，并在 staff 频道发系统提示。
// 开启期间新加入的成员不论信任档都不能发言（老成员照常）；阈值进群模板 / 自建群配置。

/** 防突袭阈值（模板字段，运营可单群覆盖；ADR-0282 §2）。 */
export interface GroupRaidConfig {
  /** 1 分钟内加入多少人算突袭。 */
  readonly raidJoinPerMinute: number;
  /** 还必须是前 1 小时「每分钟均值」的多少倍。 */
  readonly raidJoinMultiplier: number;
  /** 自动开启的持续秒数（默认 30 分钟）。 */
  readonly raidDurationSeconds: number;
}

export const DEFAULT_GROUP_RAID: GroupRaidConfig = {
  raidJoinPerMinute: 100,
  raidJoinMultiplier: 10,
  raidDurationSeconds: 30 * 60,
};

/**
 * 触发判据：本分钟加入数 ≥ 阈值，且 ≥ 前 1 小时均值 × 倍数。
 * 前 1 小时没有任何加入时均值按 0 算，此时只看绝对阈值（一个新建的热群也可能因此自动开）。
 */
export function groupRaidShouldAutoEnable(
  input: {
    readonly joinsLastMinute: number;
    readonly joinsPriorHour: number;
  },
  config: GroupRaidConfig,
): boolean {
  if (input.joinsLastMinute < config.raidJoinPerMinute) return false;
  const priorPerMinute = input.joinsPriorHour / 59;
  return input.joinsLastMinute >= config.raidJoinMultiplier * priorPerMinute;
}

/** 这个成员在防突袭期间能不能发言：只有「开启之后才加入」的成员受限；开启前就在群里的人照常。 */
export function groupRaidRestrictedOf(input: {
  readonly joinedAtMs: number | null;
  readonly raidStartedAtMs: number | null;
  readonly raidUntilMs: number | null;
  readonly nowMs: number;
}): boolean {
  if (input.raidUntilMs === null || input.raidStartedAtMs === null) return false;
  if (input.nowMs >= input.raidUntilMs) return false;
  // 没有入群时刻（老行 / 快照缺失）按老成员放行，不误伤。
  if (input.joinedAtMs === null) return false;
  return input.joinedAtMs >= input.raidStartedAtMs;
}
