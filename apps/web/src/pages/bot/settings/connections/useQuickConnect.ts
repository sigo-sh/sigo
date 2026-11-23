// 一键连接的状态（ADR-0335）：连接页 Add 行与连接详情「Add another account」共用，对话框由 `QuickConnectDialog` 渲染。
import { useState } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";

import type { BotOwnerSession, BotView } from "@sigla/bot";
import { useConnectConnector, type ConnectorCatalogEntryView } from "@sigla/connectors";
import { toast } from "@sigla/uikit/ui/sonner";

import { shellAdapter } from "@/platform/shell-adapter/shellAdapter";

/**
 * 一键连接的状态：`start(entry)` 必须在点击的同步段里调（web 先开弹窗）。`busyConnectorId` 给行内按钮转圈；对话框由
 * `QuickConnectDialog` 渲染。
 */
export function useQuickConnect(session: BotOwnerSession, bots: readonly BotView[]) {
  const { i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const [connector, setConnector] = useState<ConnectorCatalogEntryView | null>(null);
  const port = shellAdapter().connectAuth;
  const flow = useConnectConnector(session, port, {
    autoConfirm: true,
    onConnected: ({ connectionId, reconnected, alias }) => {
      const title = connector?.title ?? "";
      toast.success(
        reconnected && alias !== null
          ? i18n._(msg({ message: `Reconnected ${alias}` }))
          : i18n._(msg({ message: `${title} connected` })),
      );
      setConnector(null);
      void navigate({
        to: "/$locale/bot/connections/$connectionId",
        params: { locale, connectionId },
      });
    },
  });
  const start = (entry: ConnectorCatalogEntryView) => {
    setConnector(entry);
    if (entry.method === "link") return;
    flow.connect(
      entry.connectorId,
      bots.map((bot) => bot.botId),
    );
  };
  const close = () => {
    const { phase } = flow;
    if (
      phase.kind === "starting" ||
      phase.kind === "waiting" ||
      phase.kind === "blocked" ||
      phase.kind === "confirm"
    ) {
      flow.cancel();
    } else {
      flow.reset();
    }
    setConnector(null);
  };
  const busyConnectorId =
    connector !== null && flow.phase.kind !== "idle" && flow.phase.kind !== "failed"
      ? connector.connectorId
      : null;
  return { session, bots, connector, flow, port, start, close, busyConnectorId };
}

export type QuickConnect = ReturnType<typeof useQuickConnect>;
