// 开写的增量授权（ADR-0290 §4，SIGLA-2394）：授予页点 Write（连接缺写 scope）与聊天里的 Grant permission 卡共用一个状态机——对这个
// 连接开系统认证会话，要读 + 写 scope；回调成功这个 bot 的授予才落为 Write，所有者关掉会话 / 在同意页取消即保持原级别。
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { useConnectConnector } from "@sigla/connectors";

import { MOBILE_CONNECT_AUTH_PORT } from "../../platform/bot/connectAuthSession";
import { notify } from "../../platform/feedback/feedback";

export function useConnectionWriteUpgrade(session: BotOwnerSession | null | undefined) {
  const { t } = useLingui();
  const flow = useConnectConnector(session, MOBILE_CONNECT_AUTH_PORT, {
    onConnected: () => notify(t`Write access is on.`, "success"),
  });
  const { phase } = flow;
  const busy = phase.kind === "starting" || phase.kind === "waiting";
  return {
    phase,
    busy,
    /** 正在开写的（连接, bot）：授予页据此在 Write 那一行转圈。 */
    upgrading: busy ? flow.upgrading : null,
    failure:
      phase.kind === "failed"
        ? phase.reason === "denied"
          ? t`Write access wasn’t granted. This bot keeps its current access.`
          : t`Couldn’t turn on write access. Please try again.`
        : null,
    upgrade: (connectorId: string, connectionId: string, botId: string) => {
      if (!busy) flow.upgrade(connectorId, connectionId, botId);
    },
  };
}
