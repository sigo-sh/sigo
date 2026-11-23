// 连接详情（ADR-0295 §4）：头部 + 需处理横幅（`needs_reauth`：一句原因 + 就地 Reconnect，别名与授予保留，SIGLA-2393）+ Bot access
//（一个 bot 一行，Off / Read / Write）+ Details（改名、断开）。HL 头部写「Trading account · Built-in」、Write 行下说明交易仍归交易策略、
// Details 换成「Manage delegation」链到委托页（Bot 设置的 Trading 区），没有断开、不能改名。非内置连接的 Write 行下多一行 Own writes
//（Ask / Auto，SIGLA-2395）。Google Drive 多一节 Files（bot 能碰的文件清单 + Add files，SIGLA-2401）。
import { Fragment, useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import type { BotOwnerSession, BotView } from "@sigla/bot";
import {
  useConnectorCatalog,
  type ConnectionView,
  type ConnectorCatalogEntryView,
} from "@sigla/connectors";
import { isCustomMcpConnectorId, needsAttention } from "@sigla/connectors/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { SettingsGroup, SettingsRow, SettingsSection } from "@sigla/uikit";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";

import { ConnectionReconnectAction } from "@/platform/bot/ConnectionReconnectAction";

import { GrantControl } from "../../GrantControl";
import { NoTrainingModelHint } from "../../NoTrainingModelHint";
import { CustomMcpSection } from "./CustomMcpSection";
import { DisconnectConnectionDialog } from "./DisconnectConnectionDialog";
import { DriveFilesSection } from "./DriveFilesSection";
import { LinkConnectorDialog } from "./LinkConnectorDialog";
import { OwnWriteModeControl } from "./OwnWriteModeControl";
import { RenameConnectionDialog } from "./RenameConnectionDialog";

export function ConnectionDetail({
  session,
  connection,
  bots,
  onAddAnother,
}: {
  readonly session: BotOwnerSession;
  readonly connection: ConnectionView;
  readonly bots: readonly BotView[];
  /** 同一 connector 再加一个账号（一键连接，ADR-0335）：必须在点击的同步段里调。 */
  readonly onAddAnother: (entry: ConnectorCatalogEntryView) => void;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const botName = new Map(bots.map((bot) => [bot.botId, bot.name]));
  const grants = connection.grants.filter((grant) => botName.has(grant.botId));
  // 账号绑定类（Telegram）的「重新连接」是再走一次绑定链接（同一个 chat 写回原连接），不走 OAuth（SIGLA-2400）。
  const catalogEntry = useConnectorCatalog(session, ACTIVE_MARKET_DATA_DEMAND).data?.find(
    (entry) => entry.connectorId === connection.connectorId,
  );
  const [relinking, setRelinking] = useState(false);
  return (
    <div
      className="flex min-w-0 flex-col gap-6"
      data-testid={`bot-connection-${connection.connectionId}`}
    >
      <div className="flex flex-col gap-0.5">
        <span className="text-title leading-6 font-semibold">{connection.title}</span>
        <span className="text-muted-foreground text-label" data-testid="bot-connection-subtitle">
          {connection.builtin
            ? t`Trading account · Built-in`
            : isCustomMcpConnectorId(connection.connectorId)
              ? `${t`Custom MCP server`} · ${connection.externalAccount ?? ""}`
              : `${connection.alias} · ${connection.externalAccount ?? ""}`}
        </span>
      </div>
      {needsAttention(connection) && (
        <Alert variant="destructive" data-testid="bot-connection-reauth-banner">
          <AlertTitle>{t`Reconnect needed`}</AlertTitle>
          <AlertDescription>
            <span>
              {i18n._(
                msg({
                  message: `${ph({ title: connection.title })} stopped accepting Sigla’s access. Reconnect to keep using it. The name and bot access stay the same.`,
                }),
              )}
            </span>
            {catalogEntry?.method === "link" ? (
              <Button
                size="small"
                className="w-fit"
                data-testid="bot-connection-relink"
                onClick={() => setRelinking(true)}
              >
                {t`Connect again`}
              </Button>
            ) : (
              <ConnectionReconnectAction
                session={session}
                connectorId={connection.connectorId}
                connectionId={connection.connectionId}
                alias={connection.alias}
                testId="bot-connection-reconnect"
              />
            )}
            {relinking && catalogEntry !== undefined && (
              <LinkConnectorDialog
                session={session}
                connector={catalogEntry}
                bots={[]}
                relink
                onClose={() => setRelinking(false)}
              />
            )}
          </AlertDescription>
        </Alert>
      )}
      <SettingsSection title={t`Bot access`}>
        <SettingsGroup>
          {grants.length === 0 ? (
            <SettingsRow label={t`No bots yet`} />
          ) : (
            grants.map((grant) => {
              const name = botName.get(grant.botId) ?? "";
              return (
                <Fragment key={grant.botId}>
                  <SettingsRow
                    label={name}
                    description={
                      connection.builtin && grant.level === "write" ? (
                        <>
                          {t`Can propose trades. Execution follows this bot's trading policy.`}{" "}
                          <Link
                            to="/$locale/bot/settings"
                            params={{ locale }}
                            className="text-foreground underline"
                          >
                            {t`Trading limits`}
                          </Link>
                        </>
                      ) : connection.needsNoTrainingModel && grant.level !== "off" ? (
                        <NoTrainingModelHint testId={`no-training-hint-${grant.botId}`} />
                      ) : undefined
                    }
                  >
                    <GrantControl
                      session={session}
                      connectionId={connection.connectionId}
                      botId={grant.botId}
                      level={grant.level}
                      writable={connection.writable}
                      connectorId={connection.connectorId}
                      writeAuthorized={connection.writeAuthorized}
                      label={i18n._(
                        msg({
                          message: `${ph({ bot: name })} access to ${ph({ connection: connection.title })}`,
                        }),
                      )}
                    />
                  </SettingsRow>
                  {!connection.builtin && grant.level === "write" && (
                    <SettingsRow
                      className="pl-8"
                      label={t`Own writes`}
                      description={t`Auto makes changes in this account without asking. Anything sent to other people is always confirmed.`}
                      data-testid={`own-writes-row-${grant.botId}`}
                    >
                      <OwnWriteModeControl
                        session={session}
                        connectionId={connection.connectionId}
                        botId={grant.botId}
                        writeMode={grant.writeMode}
                        label={i18n._(
                          msg({
                            message: `${ph({ bot: name })} own writes on ${ph({ connection: connection.title })}`,
                          }),
                        )}
                      />
                    </SettingsRow>
                  )}
                </Fragment>
              );
            })
          )}
        </SettingsGroup>
      </SettingsSection>
      {isCustomMcpConnectorId(connection.connectorId) && (
        <CustomMcpSection session={session} connection={connection} />
      )}
      {connection.files !== null && (
        <DriveFilesSection session={session} connection={connection} files={connection.files} />
      )}
      {!connection.builtin && (
        <ConnectionManagement
          session={session}
          connection={connection}
          bots={bots}
          catalogEntry={catalogEntry}
          onAddAnother={onAddAnother}
        />
      )}
      {connection.builtin && (
        <SettingsSection title={t`Details`}>
          <SettingsGroup>
            <SettingsRow
              label={t`Trading authorization`}
              description={t`The agent wallet your bots trade with.`}
            >
              <Button variant="outline" size="small" asChild>
                <Link
                  to="/$locale/bot/settings"
                  params={{ locale }}
                  data-testid="bot-connection-manage-delegation"
                >
                  {t`Manage delegation`}
                </Link>
              </Button>
            </SettingsRow>
          </SettingsGroup>
          <p className="text-muted-foreground text-label" data-testid="bot-connection-builtin-note">
            {t`Hyperliquid is your trading account and can't be disconnected. Set a bot to Off to hide its trading tools.`}
          </p>
        </SettingsSection>
      )}
    </div>
  );
}

/**
 * 非内置连接的 Details（ADR-0295 §4 / §8）：别名（就地改名）+ 加另一个账号（ADR-0335 从列表挪来，到上限写明）+ 断开（页内确认框列出
 * 受影响的 bot）。
 */
function ConnectionManagement({
  session,
  connection,
  bots,
  catalogEntry,
  onAddAnother,
}: {
  readonly session: BotOwnerSession;
  readonly connection: ConnectionView;
  readonly bots: readonly BotView[];
  readonly catalogEntry: ConnectorCatalogEntryView | undefined;
  readonly onAddAnother: (entry: ConnectorCatalogEntryView) => void;
}) {
  const { t, i18n } = useLingui();
  const [renaming, setRenaming] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  return (
    <SettingsSection title={t`Details`}>
      <SettingsGroup>
        {/* 自加 MCP 的名字就是 tool 前缀 `mcp_<name>__`（添加时定），不在这里改 */}
        {!isCustomMcpConnectorId(connection.connectorId) && (
          <SettingsRow
            label={t`Name`}
            description={t`Bots see the new name from their next message.`}
          >
            <span className="text-body font-mono" data-testid="bot-connection-alias">
              {connection.alias}
            </span>
            <Button
              variant="outline"
              size="small"
              data-testid="bot-connection-rename"
              onClick={() => setRenaming(true)}
            >
              {t`Rename`}
            </Button>
          </SettingsRow>
        )}
        {catalogEntry !== undefined && !isCustomMcpConnectorId(connection.connectorId) && (
          <SettingsRow
            label={t`Add another account`}
            description={
              catalogEntry.connected >= catalogEntry.limit
                ? i18n._(
                    msg({
                      message: `Up to ${ph({ limit: catalogEntry.limit })} ${ph({ title: catalogEntry.title })} accounts`,
                    }),
                  )
                : undefined
            }
          >
            <Button
              variant="outline"
              size="small"
              data-testid={`bot-connect-another-${connection.connectorId}`}
              disabled={catalogEntry.connected >= catalogEntry.limit}
              onClick={() => onAddAnother(catalogEntry)}
            >
              {t`Add`}
            </Button>
          </SettingsRow>
        )}
        <SettingsRow
          label={t`Disconnect`}
          description={
            isCustomMcpConnectorId(connection.connectorId)
              ? t`Removes this server and deletes its saved URL and key.`
              : t`Deletes the saved sign-in for this account.`
          }
        >
          <Button
            variant="destructive"
            size="small"
            data-testid="bot-connection-disconnect"
            onClick={() => setDisconnecting(true)}
          >
            {t`Disconnect`}
          </Button>
        </SettingsRow>
      </SettingsGroup>
      <RenameConnectionDialog
        session={session}
        connection={connection}
        open={renaming}
        onOpenChange={setRenaming}
      />
      <DisconnectConnectionDialog
        session={session}
        connection={connection}
        bots={bots}
        open={disconnecting}
        onOpenChange={setDisconnecting}
      />
    </SettingsSection>
  );
}
