// 交易门卡在 Resolving 且账户层报了错（Keychain 读 agent key 失败 / 链上复核失败）时，
// 点写按钮不能再静默 no-op：要出错误提示并触发重试（SIGLA-1398 包 D）。纯判据，便于单测。
import type { TradingGateKind } from "@sigla/account";

export function shouldSurfaceResolvingError(
  kind: TradingGateKind,
  refreshError: Error | null,
): boolean {
  return kind === "Resolving" && refreshError !== null;
}
