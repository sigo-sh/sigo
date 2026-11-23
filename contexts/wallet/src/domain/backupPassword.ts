// 备份密码的验证提醒（ADR-0183 决策 5）：上次证明记得密码（设定 / 加入 / 验证 / 修改 / 重置 / 恢复成功）满 90 天，
// 「Verify backup password」亮提醒点——温和提醒、不弹窗。开关关着没有备份密码，不提醒。

/** 多久没验证过备份密码就提醒（90 天）。 */
export const BACKUP_PASSWORD_CHECK_INTERVAL_MS = 90 * 24 * 60 * 60 * 1000;

export interface BackupPasswordCheckState {
  readonly enabled: boolean;
  /** 最近一次证明记得备份密码的时间；从没有 = `undefined`。 */
  readonly passwordVerifiedAt: number | undefined;
}

/** 该提醒验证备份密码了：开关开着，且从没验证过或距上次验证已满 90 天。 */
export function backupPasswordCheckDue(state: BackupPasswordCheckState, now: number): boolean {
  if (!state.enabled) return false;
  if (state.passwordVerifiedAt === undefined) return true;
  return now - state.passwordVerifiedAt >= BACKUP_PASSWORD_CHECK_INTERVAL_MS;
}
