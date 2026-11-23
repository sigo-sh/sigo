// 首次使用 sheet 的云端态判定（SIGLA-1530 · ADR-0181 决策 7）。纯函数：把云清单这次读的结果收敛成四态，
// 决定按钮顺序与文案。
// 🔴 读失败（离线 / 未登录 iCloud / 授权被取消）≠ 没有备份：前者可能有备份只是读不到，当成「没有」会把
// 「恢复」降级、用户以为自己没备份而新建了钱包；故单列 `unreadable` 并给重试。
// 唯一例外 `unsupported`（设备根本没有云备份能力）是确定性的「不会有」，不显示恢复入口，也无从重试。
import type { CloudBackupUnavailableReason, ListCloudBackupsResult } from "@sigla/wallet";

export type SetupWalletCloudState =
  | { readonly kind: "loading" }
  | { readonly kind: "found"; readonly count: number }
  | { readonly kind: "none" }
  | { readonly kind: "unreadable"; readonly unavailable: CloudBackupUnavailableReason | undefined }
  | { readonly kind: "unsupported" };

export function selectSetupWalletCloudState(input: {
  readonly result: ListCloudBackupsResult | undefined;
  readonly isError: boolean;
  readonly isFetching: boolean;
  /** 云清单里可恢复的钱包数（wallet 的 `restorableBackupCountOf()`；清单未读到 ⇒ undefined）。 */
  readonly restorableCount: number | undefined;
}): SetupWalletCloudState {
  const { result, isError, isFetching } = input;
  if (result === undefined && !isError) return { kind: "loading" };
  if (result === undefined || !result.ok) {
    if (
      result?.ok === false &&
      result.reason === "cloudUnavailable" &&
      result.unavailable === "unsupported"
    )
      return { kind: "unsupported" };
    // 重试期间回到加载态，避免按钮在「读不到」与结果之间闪烁
    if (isFetching) return { kind: "loading" };
    return {
      kind: "unreadable",
      unavailable:
        result?.ok === false && result.reason === "cloudUnavailable"
          ? result.unavailable
          : undefined,
    };
  }
  const count = input.restorableCount ?? 0;
  return count > 0 ? { kind: "found", count } : { kind: "none" };
}
