// 就地重新授权（ADR-0289 §7 / ADR-0295 §4 §9，SIGLA-2393）：聊天里的 Reconnect 卡与连接详情的需处理横幅共用。点 Reconnect 即对这个
// 连接发起授权（同一套交接：web 弹窗 / 桌面系统浏览器），只认它原来的账号；回调即落成，不弹确认，别名与 bot 授予不变。
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { useConnectConnector, type ConnectPhase } from "@sigla/connectors";
import { Button } from "@sigla/uikit/ui/button";
import { Spinner } from "@sigla/uikit/ui/spinner";

import { shellAdapter } from "@/platform/shell-adapter/shellAdapter";

export function ConnectionReconnectAction({
  session,
  connectorId,
  connectionId,
  alias,
  testId,
}: {
  readonly session: BotOwnerSession;
  readonly connectorId: string;
  readonly connectionId: string;
  readonly alias: string;
  readonly testId: string;
}) {
  const { t, i18n } = useLingui();
  const port = shellAdapter().connectAuth;
  const flow = useConnectConnector(session, port);
  const { phase } = flow;
  if (phase.kind === "connected") {
    return (
      <span className="text-body text-success" role="status" data-testid={`${testId}-done`}>
        {i18n._(msg({ message: `Reconnected ${alias}` }))}
      </span>
    );
  }
  if (phase.kind === "starting" || phase.kind === "waiting" || phase.kind === "blocked") {
    return (
      <div className="flex flex-wrap items-center gap-2" data-testid={`${testId}-waiting`}>
        <span className="text-body text-muted-foreground flex items-center gap-2">
          <Spinner className="size-4" />
          {t`Waiting for sign-in…`}
        </span>
        {(phase.kind === "blocked" || port.kind === "external") && phase.kind !== "starting" && (
          <Button size="small" variant="secondary" onClick={flow.reopen}>
            {t`Open sign-in`}
          </Button>
        )}
        <Button size="small" variant="ghost" onClick={flow.cancel}>
          {t`Cancel`}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        size="small"
        data-testid={`${testId}-button`}
        onClick={() => flow.reconnect(connectorId, connectionId)}
      >
        {t`Reconnect`}
      </Button>
      {phase.kind === "failed" && (
        <span className="text-label text-destructive" role="alert" data-testid={`${testId}-error`}>
          <ReconnectFailure phase={phase} />
        </span>
      )}
    </div>
  );
}

function ReconnectFailure({
  phase,
}: {
  readonly phase: Extract<ConnectPhase, { kind: "failed" }>;
}) {
  const { t } = useLingui();
  switch (phase.reason) {
    case "account_mismatch":
      return t`That’s a different account. Sign in with the account you connected before.`;
    case "denied":
      return t`You cancelled the sign-in. Nothing changed.`;
    case "expired":
      return t`The sign-in took too long. Please try again.`;
    default:
      return t`Couldn’t reconnect. Please try again.`;
  }
}
