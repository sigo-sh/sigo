// Grant permission 卡（ADR-0289 §5 / ADR-0290 §4，SIGLA-2394）：写 tool 撞上写 scope 在对方被收回（授予仍是 Write）时附在结果里。
// 「Grant permission」就地对这个连接发起增量授权（同开写那条路），回调成功后写 tool 恢复可用；「Manage」进连接详情。
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { KeyRound } from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import { useConnectConnector, type ConnectionGrantPermissionCard } from "@sigla/connectors";
import { Button } from "@sigla/uikit/ui/button";
import { Spinner } from "@sigla/uikit/ui/spinner";

import { shellAdapter } from "@/platform/shell-adapter/shellAdapter";

function GrantPermissionAction({
  session,
  card,
}: {
  readonly session: BotOwnerSession;
  readonly card: ConnectionGrantPermissionCard;
}) {
  const { t } = useLingui();
  const port = shellAdapter().connectAuth;
  const flow = useConnectConnector(session, port);
  const { phase } = flow;
  if (phase.kind === "connected") {
    return (
      <span
        className="text-body text-success"
        role="status"
        data-testid="bot-card-grant-permission-done"
      >
        {t`Permission granted`}
      </span>
    );
  }
  if (phase.kind === "starting" || phase.kind === "waiting" || phase.kind === "blocked") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body text-muted-foreground flex items-center gap-2">
          <Spinner className="size-4" />
          {t`Waiting for permission…`}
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
        data-testid="bot-card-grant-permission-button"
        onClick={() => flow.upgrade(card.connectorId, card.connectionId, card.botId)}
      >
        {t`Grant permission`}
      </Button>
      {phase.kind === "failed" && (
        <span className="text-label text-destructive" role="alert">
          {phase.reason === "denied"
            ? t`Write access wasn’t granted. This bot keeps its current access.`
            : t`Couldn’t turn on write access. Please try again.`}
        </span>
      )}
    </div>
  );
}

export function BotConnectionGrantPermissionCard({
  card,
  session,
}: {
  readonly card: ConnectionGrantPermissionCard;
  readonly session?: BotOwnerSession | undefined;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <div
      data-testid={`bot-card-connection-grant-permission-${card.connectionId}`}
      className="bg-fill-2 rounded-container flex flex-col gap-3 px-3 py-3"
    >
      <div className="flex items-start gap-3">
        <KeyRound className="text-warning mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="text-body block truncate leading-5 font-medium">
            {`${card.title} · ${card.alias}`}
          </span>
          <span className="text-muted-foreground text-label block">
            {t`Permission to write was removed. Grant it again so this bot can make changes.`}
          </span>
        </span>
      </div>
      <div className="flex flex-wrap items-start gap-2">
        {session !== undefined && <GrantPermissionAction session={session} card={card} />}
        <Button size="small" variant="ghost" asChild>
          <Link
            to="/$locale/bot/connections/$connectionId"
            params={{ locale, connectionId: card.connectionId }}
          >
            {t`Manage`}
          </Link>
        </Button>
      </div>
    </div>
  );
}
