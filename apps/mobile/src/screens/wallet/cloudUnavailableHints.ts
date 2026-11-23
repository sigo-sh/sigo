// 云端不可用原因 → 引导文案（SIGLA-1497）：引导面、备份提交失败、恢复提交失败三处共用这一份。
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { CloudBackupUnavailableReason } from "@sigla/wallet";

export const CLOUD_UNAVAILABLE_HINTS = {
  noAccount: msg`Sign in to iCloud and turn on iCloud Drive in Settings, then try again.`,
  authRequired: msg`Allow Sigla to store its backup in your Google Drive, then try again.`,
  unsupported: msg`This device doesn’t support cloud backup. Write down your recovery phrase instead.`,
} satisfies Record<CloudBackupUnavailableReason, MessageDescriptor>;
