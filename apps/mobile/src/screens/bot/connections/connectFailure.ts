// 连接失败的一句话（ADR-0295 §5）：连接页一键连接与「连接前说明」屏共用。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { ConnectPhase } from "@sigla/connectors";

export function connectFailureText(
  i18n: I18n,
  phase: Extract<ConnectPhase, { kind: "failed" }>,
  provider: string,
): string {
  switch (phase.reason) {
    case "denied":
      return i18n._(msg({ message: `You cancelled on ${provider}. Nothing was connected.` }));
    case "expired":
      return i18n._(msg`The sign-in took too long. Please try again.`);
    case "limit":
    case "connection_limit":
      return i18n._(
        msg`You’ve reached the limit for this service. Disconnect an account to add another.`,
      );
    case "account_mismatch":
      return i18n._(
        msg`That’s a different account. Sign in with the account you connected before.`,
      );
    default:
      return i18n._(msg`Couldn’t connect. Please try again.`);
  }
}
