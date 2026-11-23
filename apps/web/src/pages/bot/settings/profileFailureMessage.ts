// 画像增删改失败的一句话（设置页 Profile 区的行内编辑与删除共用）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { BotProfileError, PROFILE_ENTRY_MAX_LENGTH } from "@sigla/bot/shell";

export function useProfileFailureMessage(): (error: unknown) => string {
  const { t, i18n } = useLingui();
  return (error) => {
    const failure = error instanceof BotProfileError ? error.failure : "unknown";
    switch (failure) {
      case "profile_full":
        return t`Your profile is full. Remove something first.`;
      case "entry_not_found":
        return t`This entry no longer exists.`;
      case "validation_error": {
        const max = PROFILE_ENTRY_MAX_LENGTH;
        return i18n._(msg({ message: `Write 1 to ${ph({ max })} characters.` }));
      }
      case "session_invalid":
        return t`Your sign-in has expired. Sign in again to continue.`;
      // 撤销专用的失败码（SIGLA-2022），增改删不会出现
      case "approval_not_found":
      case "entry_changed":
      case "already_undone":
      case "unknown":
        return t`Couldn’t reach Bot. Check your connection and try again.`;
    }
  };
}
