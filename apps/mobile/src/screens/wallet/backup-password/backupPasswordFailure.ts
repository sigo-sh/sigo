// 备份密码三屏的失败归类（ADR-0183 决策 5）：命令的业务拒绝 → 就地提示种类；重置页路由。
import type {
  ChangeBackupPasswordResult,
  CloudBackupUnavailableReason,
  ResetBackupPasswordResult,
  VerifyBackupPasswordResult,
} from "@sigla/wallet";

export const RESET_BACKUP_PASSWORD_ROUTE = "/wallet/reset-backup-password";

/** 密码命令失败的就地提示种类（留在本屏、可重试）。 */
export type BackupPasswordFailure =
  | {
      readonly kind:
        | "wrongPassword"
        | "weakPassword"
        | "backupNotFound"
        | "cloudBackupOff"
        | "unreachable"
        | "failed";
    }
  | { readonly kind: "unavailable"; readonly reason: CloudBackupUnavailableReason };

/** 命令的业务拒绝 → 就地提示种类。 */
export function backupPasswordFailureOf(
  rejection: Exclude<
    VerifyBackupPasswordResult | ChangeBackupPasswordResult | ResetBackupPasswordResult,
    { readonly ok: true }
  >,
): BackupPasswordFailure {
  switch (rejection.reason) {
    case "cloudUnavailable":
      return { kind: "unavailable", reason: rejection.unavailable };
    case "cloudUnreachable":
      return { kind: "unreachable" };
    // 认不出的密钥文件（更新版本 App 封的 / 损坏）对用户与「打不开」同一处境：重置即可另起一套
    case "backupUnsupported":
      return { kind: "backupNotFound" };
    default:
      return { kind: rejection.reason };
  }
}
