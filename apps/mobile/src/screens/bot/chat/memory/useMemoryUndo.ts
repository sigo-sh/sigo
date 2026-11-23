// 记忆行的撤销（SIGLA-2024，同 web SIGLA-2023）：整条线程共用一个撤销 mutation，按审批 id 认行。撤销成功后线程里的回执推送把那一行变成
// 「已撤销」，画像由 hook 自己重拉；失败给 toast（别处已撤过不提示，回执会推过来）。
import { useLingui } from "@lingui/react/macro";

import { useUndoProfileEntry } from "@sigla/bot";
import { BotProfileError } from "@sigla/bot/shell";

import { notify } from "../../../../platform/feedback/feedback";
import type { UserSessionMetadata } from "../../../../platform/users/userSessionAccess";
import type { MemoryUndo } from "./BotMemoryNote";

function useUndoFailure(): (error: Error) => string | null {
  const { t } = useLingui();
  return (error) => {
    const failure = error instanceof BotProfileError ? error.failure : "unknown";
    if (failure === "already_undone") return null;
    if (failure === "entry_changed")
      return t`This changed in your profile since. Edit it there instead.`;
    if (failure === "session_invalid")
      return t`Your sign-in has expired. Sign in again to continue.`;
    return t`Couldn’t undo. Check your connection and try again.`;
  };
}

export function useMemoryUndo(session: UserSessionMetadata): MemoryUndo {
  const undo = useUndoProfileEntry(session);
  const failure = useUndoFailure();
  return {
    approvalId: undo.isPending ? (undo.variables ?? null) : null,
    onUndo: (approvalId) =>
      undo.mutate(approvalId, {
        onError: (error) => {
          const message = failure(error);
          if (message !== null) notify(message, "error");
        },
      }),
  };
}
