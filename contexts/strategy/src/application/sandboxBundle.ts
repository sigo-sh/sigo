import type { SandboxBundle, StrategyRepository } from "./ports";

// 沙箱包（ADR-0227 第 3 条）：所有者当天（UTC）用到的版本——回测跑过的、模拟部署推进过的——打进同一个 Dynamic Worker，
// 计费按「每天用到的不同 Worker」算。

/**
 * 版本保存时的 DSL 版本，随回测 / 预热 / 推进的输入进沙箱（SIG-205：版本相关的语义按它，例如 `qty_percent` 只对新版本生效）。
 * 找不到版本时不给，引擎按当前版本。
 */
export function versionDslVersion(
  repository: StrategyRepository,
  versionId: string,
): { readonly dslVersion?: number } {
  const version = repository.getVersion(versionId);
  return version === null ? {} : { dslVersion: version.dslVersion };
}

/** 把版本记进 `day`（UTC 日起点）那天的沙箱包，返回这个包。产物等沙箱真要装载时才读。 */
export function enterSandboxBundle(
  repository: StrategyRepository,
  day: number,
  versionId: string,
): SandboxBundle {
  repository.addToSandboxBundle(day, versionId);
  const versionIds = repository.listSandboxBundleIds(day);
  return { versionIds, loadCode: () => repository.getExecutableVersions(versionIds) };
}
