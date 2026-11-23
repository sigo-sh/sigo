// 「去选文件」卡（SIGLA-2401，ADR-0291 §3.3）：`google_drive__request_files` 附在结果里。「Choose files」就地打开 Google Picker（web 弹窗 /
// 桌面系统浏览器），选完写进这个连接的文件清单，bot 下一轮就能读。卡上只有品牌名与别名（模型不能往卡上写字）；没给会话（纯展示）只出说明。
import { useLingui } from "@lingui/react/macro";
import { FolderOpen } from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import type { DriveRequestFilesCard } from "@sigla/connectors";

import { DriveFilesAction } from "../../DriveFilesAction";

export function BotDriveRequestFilesCard({
  card,
  session,
}: {
  readonly card: DriveRequestFilesCard;
  readonly session?: BotOwnerSession | undefined;
}) {
  const { t } = useLingui();
  return (
    <div
      data-testid={`bot-card-drive-request-files-${card.connectionId}`}
      className="bg-fill-2 rounded-container flex flex-col gap-3 px-3 py-3"
    >
      <div className="flex items-start gap-3">
        <FolderOpen className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="text-body block truncate leading-5 font-medium">
            {`${card.title} · ${card.alias}`}
          </span>
          <span className="text-muted-foreground text-label block">
            {t`Your bot asked for more files. Choose the ones it may use; it can't see the rest of your Drive.`}
          </span>
        </span>
      </div>
      {session !== undefined && (
        <DriveFilesAction
          session={session}
          connectionId={card.connectionId}
          label={t`Choose files`}
          testId="bot-card-drive-choose"
        />
      )}
    </div>
  );
}
