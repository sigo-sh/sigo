// 观察点库「被谁用」的派生（SIG-211 / SIG-213，spec §14.9）：两壳的库页、策略列表页头的提示点共用。服务端给每条用法标好
// `behind`（钉的修订比库里最新的旧）与 `latestVersion`（是策略的最新版本），这里只做组合判断，壳只管格式化。

interface ObservationUseFacts {
  readonly scriptId: string;
  readonly behind: boolean;
  readonly latestVersion: boolean;
}

interface ObservationUsageFacts {
  readonly usedBy: readonly ObservationUseFacts[];
}

/**
 * 这一行能「Update」：策略最新版本钉的修订落后于库里最新。只跑在旧版本上的部署不在这里更新——要先把策略更新出新版本，
 * 再在部署页换版本。
 */
export function canUpdateObservationUse(use: ObservationUseFacts): boolean {
  return use.behind && use.latestVersion;
}

/** 这一条有策略能更新到新版（列表行尾的「Update available」）。 */
export function observationHasUpdate(item: ObservationUsageFacts): boolean {
  return item.usedBy.some(canUpdateObservationUse);
}

/** 库里有哪条能更新（策略列表页头 Observations 按钮上的提示点）。 */
export function observationLibraryHasUpdate(items: readonly ObservationUsageFacts[]): boolean {
  return items.some(observationHasUpdate);
}

/** 用到它的策略有几条：同一条策略的最新版本与部署所在的旧版本各占一行，按策略去重。 */
export function observationStrategyCount(item: ObservationUsageFacts): number {
  return new Set(item.usedBy.map((use) => use.scriptId)).size;
}
