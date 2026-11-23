// Bot 设置页底部「Delete all Bot data」（SIGLA-1664，SIGLA-2072 随设置重构 v2 从 BotOwnerSettings 拆出）：先过系统 action sheet 确认。
import { useLingui } from "@lingui/react/macro";

import { useDeleteBotData } from "@sigla/bot";

import { notify } from "../../../platform/feedback/feedback";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import { SettingsGroup, SettingsRow, useConfirmDestructive } from "../../../ui";

export function BotDeleteAllData({
  session,
  onDeleted,
}: {
  session: UserSessionMetadata | null | undefined;
  onDeleted: () => void;
}) {
  const { t } = useLingui();
  const remove = useDeleteBotData(session);
  const confirmDestructive = useConfirmDestructive();
  if (session == null) return null;
  const confirmDelete = () =>
    confirmDestructive({
      message: t`All your bots, their conversations and routines, what they know about you and your API keys are deleted from the cloud right away. This can’t be undone.`,
      confirmLabel: t`Delete everything`,
      onConfirm: () => {
        if (remove.isPending) return;
        remove.mutate(undefined, {
          onSuccess: onDeleted,
          onError: () =>
            notify(t`Couldn’t delete your Bot data. Check your connection and try again.`, "error"),
        });
      },
    });
  return (
    <SettingsGroup
      footer={t`Deletes bots, conversations, routines, what they know about you and any API keys you added. This can’t be undone.`}
    >
      <SettingsRow
        testID="bot-settings-delete-data"
        label={t`Delete all Bot data`}
        destructive
        accessibilityRole="button"
        onPress={confirmDelete}
      />
    </SettingsGroup>
  );
}
