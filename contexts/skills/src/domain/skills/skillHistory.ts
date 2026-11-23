// 版本保留、恢复与撤销的纯规则（ADR-0307 §7.2 / §7.3）：DO 落库与两壳的 History tab 共用同一份判据。

/** 每个 skill 保留最近几版内容（§7.2）；保护集另算、永不裁剪。 */
export const SKILL_RETAINED_VERSIONS = 20;

/** 保留判据要看的版本元数据。 */
export interface SkillRetentionVersion {
  readonly version: number;
  /** 污染来源集合为空。 */
  readonly trusted: boolean;
  /** 内容已被裁（元数据还在）。 */
  readonly pruned: boolean;
}

/**
 * 保护集（§7.2）：① 当前版本；② 最近一个可信版本（仍有内容的；它是级联撤销与「回到可信」的回退目标）。Routine 不再钉版本（ADR-0370）。
 */
export function skillProtectedVersions(
  versions: readonly SkillRetentionVersion[],
  currentVersion: number,
): Set<number> {
  const protectedSet = new Set<number>([currentVersion]);
  const latestTrusted = versions
    .filter((item) => item.trusted && !item.pruned)
    .reduce<number | null>(
      (latest, item) => (latest === null || item.version > latest ? item.version : latest),
      null,
    );
  if (latestTrusted !== null) protectedSet.add(latestTrusted);
  return protectedSet;
}

/** 本 skill 该裁的版本（旧的在前）：最近 20 版之外、不在保护集、内容还在的。 */
export function skillVersionsToPrune(
  versions: readonly SkillRetentionVersion[],
  currentVersion: number,
): number[] {
  const protectedSet = skillProtectedVersions(versions, currentVersion);
  const retained = new Set(
    [...versions]
      .sort((a, b) => b.version - a.version)
      .slice(0, SKILL_RETAINED_VERSIONS)
      .map((item) => item.version),
  );
  return versions
    .filter(
      (item) => !item.pruned && !retained.has(item.version) && !protectedSet.has(item.version),
    )
    .map((item) => item.version)
    .sort((a, b) => a - b);
}

/**
 * undo 的目标（§7.3）：当前版本的父版本，且它仍有内容；否则 null（只有 v1、父版本已被裁）。undo 只挂在当前版本上——之后再改过就不是
 * 「当前」了，只剩「恢复到 vN」。
 */
export function skillUndoTarget(
  history: readonly {
    readonly version: number;
    readonly parentVersion: number | null;
    readonly contentPruned: boolean;
  }[],
  currentVersion: number,
): number | null {
  const current = history.find((item) => item.version === currentVersion);
  if (current === undefined || current.parentVersion === null) return null;
  const parent = history.find((item) => item.version === current.parentVersion);
  return parent === undefined || parent.contentPruned ? null : parent.version;
}

/** 恢复到 `target` 时会被跳过的版本（介于目标与当前之间，新的在前）；恢复到父版本时为空。 */
export function skillRestoreSkips(
  versions: readonly number[],
  target: number,
  currentVersion: number,
): number[] {
  return versions
    .filter((version) => version > target && version < currentVersion)
    .sort((a, b) => b - a);
}
