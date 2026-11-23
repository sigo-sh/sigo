// Reconnect 失败的一句话原因（SIGLA-2393）：连接详情横幅与聊天 Reconnect 卡共用。
import { useLingui } from "@lingui/react/macro";

import type { ConnectPhase } from "@sigla/connectors";

export function ReconnectFailureText({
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
