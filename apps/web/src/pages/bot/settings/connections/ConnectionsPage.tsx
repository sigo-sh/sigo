// 「连接」页（SIGLA-2390 / SIGLA-2393，ADR-0295 §1–§4，ADR-0335 简化，路由 `/{locale}/bot/connections` 与
// `/{locale}/bot/connections/$connectionId`）。所有者级中枢，设置页 Bot 组的一级入口。左列两段：Connected（HL 恒第一；多个连接时每行写
//「connector · 别名」；要重新授权的行带徽标，不另起 Needs attention 段）/ Add（没连过的 connector，点 Connect 当场开授权，一键连接）；
// 右列选中连接的详情（按 bot 授予、改名、加另一个账号、断开都在那里）；窄屏上下排。入口判定与 Bot 设置页同一份。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";

import { useBots, type BotOwnerSession } from "@sigla/bot";
import {
  useConnections,
  useConnectorCatalog,
  useCustomMcpServers,
  type ConnectionView,
} from "@sigla/connectors";
import { connectionGroups, isCustomMcpConnectorId, needsAttention } from "@sigla/connectors/shell";
import { ACTIVE_MARKET_DATA_DEMAND, type MarketDataDemand } from "@sigla/shared-kernel";
import { cn, SettingsGroup, SettingsRow, SettingsSection } from "@sigla/uikit";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { SettingsTemplate } from "@/layout/templates/SettingsTemplate";
import { BotSettingsGate } from "@/pages/bot/settings/BotSettingsPage";
import { useBotTab } from "@/platform/bot/useBotTab";

import { ConnectionDetail } from "./ConnectionDetail";
import { ConnectorLogo } from "./ConnectorLogo";
import { CustomMcpAddDialog } from "./CustomMcpAddDialog";
import { CustomMcpKeepDialog } from "./CustomMcpKeepDialog";
import { QuickConnectDialog } from "./QuickConnectDialog";
import { useQuickConnect } from "./useQuickConnect";

const DEMAND: MarketDataDemand = ACTIVE_MARKET_DATA_DEMAND;

export function ConnectionsPage() {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  // 窄屏 / 深链的 `/bot/connections/$connectionId`；列表页没有该参数时选第一项（HL）。
  const { connectionId } = useParams({ strict: false });
  const tab = useBotTab(DEMAND);
  return (
    <SettingsTemplate title={t`Connectors`} data-testid="bot-connections-page">
      <Link
        to="/$locale/settings/$section"
        params={{ locale, section: "agent" }}
        className="text-muted-foreground hover:text-foreground text-label flex w-fit items-center gap-1"
      >
        <ChevronLeft className="size-3.5" aria-hidden="true" />
        {t`Settings`}
      </Link>
      <p className="text-muted-foreground text-body-lg">
        {t`Accounts your bots can use. Choose what each bot can do with each one.`}
      </p>
      <BotSettingsGate
        tab={tab}
        render={(session) => <ConnectionsBody session={session} connectionId={connectionId} />}
      />
    </SettingsTemplate>
  );
}

function ConnectionsBody({
  session,
  connectionId,
}: {
  readonly session: BotOwnerSession;
  readonly connectionId: string | undefined;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const connections = useConnections(session, DEMAND);
  const bots = useBots(session, DEMAND);
  const catalog = useConnectorCatalog(session, DEMAND);
  const customMcp = useCustomMcpServers(session, DEMAND);
  const quick = useQuickConnect(session, bots.data ?? []);
  const [addingMcp, setAddingMcp] = useState(false);
  const [keepingMcp, setKeepingMcp] = useState(false);
  if (connections.data === undefined || bots.data === undefined) {
    return <Skeleton className="h-60 w-full" data-testid="bot-connections-loading" />;
  }
  const selected =
    connections.data.find((connection) => connection.connectionId === connectionId) ??
    connections.data[0];
  const groups = connectionGroups(connections.data);
  const entries = catalog.data ?? [];
  const unconnected = entries.filter(
    (entry) => !groups.some((group) => group.connectorId === entry.connectorId),
  );
  const mcp = customMcp.data;
  const mcpFull = mcp !== undefined && mcp.max !== null && mcp.used >= mcp.max;
  const mcpPaused = mcp?.servers.filter((server) => server.planLimited) ?? [];
  const mcpStateOf = (connectionId: string) => {
    const server = mcp?.servers.find((entry) => entry.connectionId === connectionId);
    return server === undefined
      ? undefined
      : server.planLimited
        ? ("paused" as const)
        : server.status === "needs_review"
          ? ("review" as const)
          : undefined;
  };
  return (
    <div className="grid gap-6 md:grid-cols-[220px_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-6">
        <SettingsSection title={t`Connected`} data-testid="bot-connections-list">
          <SettingsGroup className="p-1">
            {groups.flatMap((group) =>
              group.connections.map((connection) => (
                <ConnectionRow
                  key={connection.connectionId}
                  connection={connection}
                  multiple={group.connections.length > 1}
                  selected={connection.connectionId === selected?.connectionId}
                  mcpState={mcpStateOf(connection.connectionId)}
                />
              )),
            )}
          </SettingsGroup>
        </SettingsSection>
        {mcp !== undefined && mcpPaused.length > 0 && (
          <Alert variant="destructive" data-testid="custom-mcp-over-limit">
            <AlertTitle>{t`Some MCP servers are paused`}</AlertTitle>
            <AlertDescription>
              <span>
                {i18n._(
                  msg({
                    message: `Your plan includes ${ph({ max: mcp.max ?? mcp.used })} custom MCP server(s). Upgrade to use all of them again, or choose which to keep.`,
                  }),
                )}
              </span>
              <Button
                size="small"
                className="w-fit"
                data-testid="custom-mcp-choose-keep"
                onClick={() => setKeepingMcp(true)}
              >
                {t`Choose servers`}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {(unconnected.length > 0 || mcp !== undefined) && (
          <SettingsSection title={t`Add`} data-testid="bot-connections-add">
            <SettingsGroup>
              {mcp !== undefined && (
                <SettingsRow
                  label={t`Custom MCP server`}
                  leading={<ConnectorLogo kind="custom-mcp" />}
                  description={
                    <span data-testid="custom-mcp-quota">
                      {mcp.max === null
                        ? i18n._(msg({ message: `${ph({ used: mcp.used })} added` }))
                        : i18n._(
                            msg({
                              message: `${ph({ used: mcp.used })} of ${ph({ max: mcp.max })}`,
                            }),
                          )}
                      {mcpFull ? ` · ${t`Upgrade to Pro to add more.`}` : ""}
                    </span>
                  }
                >
                  <Button
                    size="small"
                    variant="secondary"
                    data-testid="custom-mcp-add"
                    disabled={mcpFull}
                    onClick={() => setAddingMcp(true)}
                  >
                    {t`Add`}
                  </Button>
                </SettingsRow>
              )}
              {unconnected.map((connector) => (
                <SettingsRow
                  key={connector.connectorId}
                  label={connector.title}
                  leading={
                    <ConnectorLogo connectorId={connector.connectorId} title={connector.title} />
                  }
                >
                  <Button
                    size="small"
                    variant="secondary"
                    data-testid={`bot-connect-${connector.connectorId}`}
                    loading={quick.busyConnectorId === connector.connectorId}
                    disabled={
                      quick.busyConnectorId !== null &&
                      quick.busyConnectorId !== connector.connectorId
                    }
                    onClick={() => quick.start(connector)}
                  >
                    {t`Connect`}
                  </Button>
                </SettingsRow>
              ))}
            </SettingsGroup>
          </SettingsSection>
        )}
      </div>
      {selected !== undefined && (
        <ConnectionDetail
          session={session}
          connection={selected}
          bots={bots.data}
          onAddAnother={quick.start}
        />
      )}
      <CustomMcpAddDialog
        session={session}
        open={addingMcp}
        onOpenChange={setAddingMcp}
        onSaved={(connectionId) => {
          setAddingMcp(false);
          void navigate({
            to: "/$locale/bot/connections/$connectionId",
            params: { locale, connectionId },
          });
        }}
      />
      {mcp !== undefined && (
        <CustomMcpKeepDialog
          session={session}
          servers={mcp}
          open={keepingMcp}
          onOpenChange={setKeepingMcp}
        />
      )}
      <QuickConnectDialog quick={quick} />
    </div>
  );
}

function ConnectionRow({
  connection,
  multiple,
  selected,
  mcpState,
}: {
  /** 自加 MCP：待复核 / 超出档位停用。 */
  readonly mcpState?: "review" | "paused" | undefined;
  readonly connection: ConnectionView;
  /** 同一 connector 有多个连接（或在 Needs attention 里）：行名写「connector · 别名」。 */
  readonly multiple: boolean;
  readonly selected: boolean;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <Link
      to="/$locale/bot/connections/$connectionId"
      params={{ locale, connectionId: connection.connectionId }}
      aria-current={selected ? "page" : undefined}
      data-testid={`bot-connection-row-${connection.connectionId}`}
      className={cn(
        "rounded-control hover:bg-fill flex items-center gap-2 px-3 py-2 transition-colors",
        selected && "bg-fill",
      )}
    >
      <ConnectorLogo connectorId={connection.connectorId} title={connection.title} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body flex items-center gap-2 leading-5 font-medium">
          <span className="min-w-0 truncate">
            {multiple ? `${connection.title} · ${connection.alias}` : connection.title}
          </span>
          {needsAttention(connection) && (
            <Badge color="red" data-testid="bot-connection-reconnect-badge">
              {t`Reconnect needed`}
            </Badge>
          )}
          {mcpState === "review" && (
            <Badge color="orange" data-testid="custom-mcp-review-badge">
              {t`Review needed`}
            </Badge>
          )}
          {mcpState === "paused" && (
            <Badge color="red" data-testid="custom-mcp-paused-badge">
              {t`Paused`}
            </Badge>
          )}
        </span>
        <span className="text-muted-foreground text-label truncate leading-4">
          {connection.builtin
            ? t`Trading account`
            : isCustomMcpConnectorId(connection.connectorId)
              ? `${t`Custom MCP server`} · ${connection.alias}`
              : (connection.externalAccount ?? connection.alias)}
        </span>
      </span>
    </Link>
  );
}
