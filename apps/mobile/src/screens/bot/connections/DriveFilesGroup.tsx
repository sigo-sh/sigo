// Google Drive 连接的文件清单（SIGLA-2401，ADR-0291 §3.3；对齐 web Files 小节）：bot 能碰的只有这些文件（所有者在 Picker 里选的 + bot 建
// 的）。行点开确认移出（Drive 上的文件不动）；末行「Add files」在系统认证会话里打开 Picker。文件名是对方内容，按纯文本显示。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { useRemoveDriveFile, type ConnectionView } from "@sigla/connectors";

import { notify } from "../../../platform/feedback/feedback";
import { FieldError, SettingsGroup, SettingsRow, useConfirmDestructive } from "../../../ui";
import { useDriveFilePickerMobile } from "../useDriveFilePickerMobile";

export function DriveFilesGroup({
  session,
  connection,
  files,
}: {
  session: BotOwnerSession | null | undefined;
  connection: ConnectionView;
  files: NonNullable<ConnectionView["files"]>;
}) {
  const { t, i18n } = useLingui();
  const remove = useRemoveDriveFile(session);
  const picker = useDriveFilePickerMobile(session);
  const confirmDestructive = useConfirmDestructive();
  const kindLabel = {
    doc: t`Google Doc`,
    sheet: t`Google Sheet`,
    other: t`Other file`,
  } as const;
  const confirmRemove = (file: (typeof files)[number]) => {
    const name = file.name;
    confirmDestructive({
      title: i18n._(msg({ message: `Remove ${name}?` })),
      message: t`Your bots can no longer see this file. It stays in your Google Drive.`,
      confirmLabel: t`Remove`,
      onConfirm: () =>
        remove.mutate(
          { connectionId: connection.connectionId, fileId: file.fileId },
          { onError: () => notify(t`Couldn’t remove the file. Please try again.`, "error") },
        ),
    });
  };
  const active = connection.status === "active";
  return (
    <>
      <SettingsGroup
        caption={t`Files`}
        footer={t`Bots can only see the files you choose here and the files they create.`}
      >
        {files.length === 0 && (
          <SettingsRow testID="drive-files-empty" label={t`No files yet`} last={!active} />
        )}
        {files.map((file, index) => {
          const kind = kindLabel[file.kind];
          const sub =
            file.source === "created"
              ? i18n._(msg({ message: `${ph({ kind })} · Created by a bot` }))
              : kind;
          return (
            <SettingsRow
              key={file.fileId}
              testID={`drive-file-${file.fileId}`}
              label={file.name}
              sub={file.shared ? `${sub} · ${t`Shared`}` : sub}
              accessibilityRole="button"
              last={!active && index === files.length - 1}
              onPress={() => confirmRemove(file)}
            />
          );
        })}
        {active && (
          <SettingsRow
            testID="drive-files-add"
            label={picker.busy ? t`Choosing files in Google Drive…` : t`Add files`}
            chevron
            accessibilityRole="button"
            last
            onPress={() => {
              if (!picker.busy) picker.pick(connection.connectionId);
            }}
          />
        )}
      </SettingsGroup>
      {picker.phase.kind === "failed" && (
        <FieldError testID="drive-files-add-error">
          {t`Couldn’t open Google Drive. Try again.`}
        </FieldError>
      )}
    </>
  );
}
