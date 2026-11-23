// Google Drive「添加文件」（SIGLA-2401，ADR-0291 §3.3）：连接详情的 Files 小节与聊天里的「去选文件」卡共用。点按钮即在点击的同步段里
// 开窗（web 弹窗 / 桌面系统浏览器），打开 bot 域名下的 Picker 页；选完文件清单刷新，这里回空闲。
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { useDriveFilePicker } from "@sigla/connectors";
import { Button } from "@sigla/uikit/ui/button";
import { Spinner } from "@sigla/uikit/ui/spinner";

import { shellAdapter } from "@/platform/shell-adapter/shellAdapter";

export function DriveFilesAction({
  session,
  connectionId,
  label,
  testId,
}: {
  readonly session: BotOwnerSession;
  readonly connectionId: string;
  readonly label: string;
  readonly testId: string;
}) {
  const { t } = useLingui();
  const port = shellAdapter().connectAuth;
  const flow = useDriveFilePicker(session, port);
  const { phase } = flow;
  if (phase.kind === "starting" || phase.kind === "picking" || phase.kind === "blocked") {
    return (
      <div className="flex flex-wrap items-center gap-2" data-testid={`${testId}-waiting`}>
        <span className="text-body text-muted-foreground flex items-center gap-2">
          <Spinner className="size-4" />
          {t`Choosing files in Google Drive…`}
        </span>
        {(phase.kind === "blocked" || (port.kind === "external" && phase.kind === "picking")) && (
          <Button
            size="small"
            variant="secondary"
            onClick={flow.reopen}
            data-testid={`${testId}-reopen`}
          >
            {t`Open Google Drive`}
          </Button>
        )}
        <Button size="small" variant="ghost" onClick={flow.reset} data-testid={`${testId}-done`}>
          {t`Done`}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        size="small"
        variant="outline"
        data-testid={`${testId}-button`}
        onClick={() => flow.pick(connectionId)}
      >
        {label}
      </Button>
      {phase.kind === "failed" && (
        <span className="text-label text-destructive" role="alert" data-testid={`${testId}-error`}>
          {t`Couldn’t open Google Drive. Try again.`}
        </span>
      )}
    </div>
  );
}
