// 删除 Routine 的唯一入口（SIGLA-1684）：列表行左滑与编辑 sheet 共用——先过系统 action sheet 确认才调服务端；删除在途时再确认不重发。
// 失败提示一次（sheet 开着也立即提示）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useDeleteRoutine, type RoutineView } from "@sigla/routines";

import { notify } from "../../../platform/feedback/feedback";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import { useConfirmDestructive } from "../../../ui";

export function useConfirmDeleteRoutine(session: UserSessionMetadata, botId: string) {
  const { t, i18n } = useLingui();
  const remove = useDeleteRoutine(session, botId);
  const confirmDestructive = useConfirmDestructive();
  const confirmDelete = (routine: RoutineView, onDeleted?: () => void) => {
    const name = routine.name;
    confirmDestructive({
      message: i18n._(
        msg({ message: `Delete “${ph({ name })}”? Its past runs stay in the conversation.` }),
      ),
      confirmLabel: t`Delete routine`,
      onConfirm: () => {
        if (remove.isPending) return;
        remove.mutate(routine.routineId, {
          ...(onDeleted === undefined ? {} : { onSuccess: onDeleted }),
          onError: () =>
            notify(t`Couldn’t delete this routine. Please try again.`, "error", {
              whileSheetOpen: "show",
            }),
        });
      },
    });
  };
  return { confirmDelete, isDeleting: remove.isPending };
}
