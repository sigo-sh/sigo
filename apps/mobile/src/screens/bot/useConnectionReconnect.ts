// 就地重新授权（ADR-0289 §7 / ADR-0295 §4 §9，SIGLA-2393）：聊天里的 Reconnect 卡与连接详情的需处理横幅共用一个状态机——点 Reconnect
// 即对这个连接开系统认证会话，只认它原来的账号；回调即落成，不弹确认，别名与 bot 授予不变。
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { useConnectConnector } from "@sigla/connectors";

import { MOBILE_CONNECT_AUTH_PORT } from "../../platform/bot/connectAuthSession";
import { notify } from "../../platform/feedback/feedback";

/** Reconnect 的状态与动作：调用方把 `label` / `loading` / `onPress` 接到自己的按钮（Callout 动作钮 / 卡上的按钮）。 */
export function useConnectionReconnect(
  session: BotOwnerSession | null | undefined,
  input: { readonly connectorId: string; readonly connectionId: string; readonly alias: string },
) {
  const { t, i18n } = useLingui();
  const flow = useConnectConnector(session, MOBILE_CONNECT_AUTH_PORT, {
    onConnected: () => {
      notify(i18n._(msg({ message: `Reconnected ${input.alias}` })), "success");
    },
  });
  const { phase } = flow;
  const busy = phase.kind === "starting" || phase.kind === "waiting";
  return {
    phase,
    busy,
    label: t`Reconnect`,
    reconnect: () => {
      if (!busy) flow.reconnect(input.connectorId, input.connectionId);
    },
  };
}
