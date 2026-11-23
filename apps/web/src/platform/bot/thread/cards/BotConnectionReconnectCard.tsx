// Reconnect 卡（ADR-0295 §9，SIGLA-2393）：connector tool 撞上待重新授权的连接时附在结果里。「Reconnect」就地发起重新授权（一步修好），
// 「Manage」进连接详情。没给会话（纯展示）只出说明与 Manage。
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Link2Off } from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import type { ConnectionReconnectCard } from "@sigla/connectors";
import { Button } from "@sigla/uikit/ui/button";

import { ConnectionReconnectAction } from "../../ConnectionReconnectAction";

export function BotConnectionReconnectCard({
  card,
  session,
}: {
  readonly card: ConnectionReconnectCard;
  readonly session?: BotOwnerSession | undefined;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <div
      data-testid={`bot-card-connection-reconnect-${card.connectionId}`}
      className="bg-fill-2 rounded-container flex flex-col gap-3 px-3 py-3"
    >
      <div className="flex items-start gap-3">
        <Link2Off className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="text-body block truncate leading-5 font-medium">
            {`${card.title} · ${card.alias}`}
          </span>
          <span className="text-muted-foreground text-label block">
            {t`This account needs to be reconnected. Your bots keep their access once it’s back.`}
          </span>
        </span>
      </div>
      <div className="flex flex-wrap items-start gap-2">
        {session !== undefined && (
          <ConnectionReconnectAction
            session={session}
            connectorId={card.connectorId}
            connectionId={card.connectionId}
            alias={card.alias}
            testId="bot-card-reconnect"
          />
        )}
        <Button size="small" variant="ghost" asChild>
          <Link
            to="/$locale/bot/connections/$connectionId"
            params={{ locale, connectionId: card.connectionId }}
            data-testid="bot-card-reconnect-manage"
          >
            {t`Manage`}
          </Link>
        </Button>
      </div>
    </div>
  );
}
