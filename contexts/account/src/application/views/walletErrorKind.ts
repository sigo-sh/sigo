import { classifyWalletError, type WalletErrorKind } from "../../domain/walletError";

/**
 * 钱包错误分类的可空读法（两壳共用，经 `/shell`）：当前错误 → `WalletErrorKind`；没有错误（null / undefined）= null。
 * 判据唯一真源 = `domain/walletError` 的 `classifyWalletError`。
 */
export function walletErrorKindOf(error: unknown): WalletErrorKind | null {
  return error === null || error === undefined ? null : classifyWalletError(error);
}
