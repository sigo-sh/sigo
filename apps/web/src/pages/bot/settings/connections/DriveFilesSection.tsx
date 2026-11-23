// Google Drive 连接的文件清单（SIGLA-2401，ADR-0291 §3.3）：bot 能碰的只有这些文件（所有者在 Picker 里选的 + bot 建的）。「Add files」
// 打开 Picker；每行可移出（Drive 上的文件不动）。文件名是对方内容，按纯文本显示；共享过的文件标「Shared」（自动执行不会写它）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { useRemoveDriveFile, type ConnectionView } from "@sigla/connectors";
import { SettingsGroup, SettingsRow, SettingsSection } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";

import { DriveFilesAction } from "@/platform/bot/DriveFilesAction";

export function DriveFilesSection({
  session,
  connection,
  files,
}: {
  readonly session: BotOwnerSession;
  readonly connection: ConnectionView;
  readonly files: NonNullable<ConnectionView["files"]>;
}) {
  const { t, i18n } = useLingui();
  const remove = useRemoveDriveFile(session);
  const kindLabel = {
    doc: t`Google Doc`,
    sheet: t`Google Sheet`,
    other: t`Other file`,
  } as const;
  return (
    <SettingsSection title={t`Files`}>
      <p className="text-muted-foreground text-label" data-testid="drive-files-note">
        {t`Bots can only see the files you choose here and the files they create.`}
      </p>
      <SettingsGroup>
        {files.length === 0 ? (
          <SettingsRow label={t`No files yet`} data-testid="drive-files-empty" />
        ) : (
          files.map((file) => (
            <SettingsRow
              key={file.fileId}
              label={file.name}
              description={
                file.source === "created"
                  ? i18n._(
                      msg({ message: `${ph({ kind: kindLabel[file.kind] })} · Created by a bot` }),
                    )
                  : kindLabel[file.kind]
              }
              data-testid={`drive-file-${file.fileId}`}
            >
              {file.shared && <Badge variant="secondary">{t`Shared`}</Badge>}
              <Button
                size="small"
                variant="ghost"
                disabled={remove.isPending}
                data-testid={`drive-file-remove-${file.fileId}`}
                onClick={() =>
                  remove.mutate({ connectionId: connection.connectionId, fileId: file.fileId })
                }
              >
                {t`Remove`}
              </Button>
            </SettingsRow>
          ))
        )}
      </SettingsGroup>
      {connection.status === "active" && (
        <DriveFilesAction
          session={session}
          connectionId={connection.connectionId}
          label={t`Add files`}
          testId="drive-files-add"
        />
      )}
    </SettingsSection>
  );
}
