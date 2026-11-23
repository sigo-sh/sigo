// 「连接」入口的需处理计数徽标（ADR-0295 §3，SIGLA-2393）：账户设置的 Connections 行与 Bot 设置页的入口共用。没有需处理项（或没登录）
// 时不渲染。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useConnections } from "@sigla/connectors";
import { attentionCount } from "@sigla/connectors/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { Badge } from "@sigla/uikit/ui/badge";

import { useBotOwnerSession } from "./useBotOwnerSession";

export function ConnectionsAttentionBadge() {
  const { i18n } = useLingui();
  const { session } = useBotOwnerSession();
  const connections = useConnections(session, ACTIVE_MARKET_DATA_DEMAND);
  const count = connections.data === undefined ? 0 : attentionCount(connections.data);
  if (count === 0) return null;
  return (
    <Badge
      color="red"
      rounded="full"
      aria-label={i18n._(msg({ message: `${ph({ count })} connections need attention` }))}
      data-testid="bot-connections-attention-badge"
    >
      {count}
    </Badge>
  );
}
