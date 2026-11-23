/** Settings 行右侧控件：只订阅各包根 hook，不持有状态（ADR-0234 §1）。 */
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import { shortenAddress } from "@sigla/shared-kernel";
import {
  setConfirmBeforeOrder,
  setHideBalances,
  useConfirmBeforeOrder,
  useHideBalances,
} from "@sigla/trade-settings";
import { Button } from "@sigla/uikit/ui/button";
import { Switch } from "@sigla/uikit/ui/switch";

import { useHyperliquidAuth } from "@/platform/auth";
import { usePhoneSignPending } from "@/platform/auth/paired-phone/usePhoneSignPending";
import { ConnectionsAttentionBadge } from "@/platform/bot/ConnectionsAttentionBadge";
import { isTestnet } from "@/platform/shell/env";

/** 「Signals from this computer」→ 本机活动记录页底的遥测字段清单（SIGLA-2264，桌面壳才有这一行）。 */
export function SignalsFromComputerControl() {
  const { locale } = useParams({ from: "/$locale" });
  return (
    <Button asChild variant="outline" size="small" data-testid="settings-signals-from-computer">
      <Link to="/$locale/bot/activity-log" params={{ locale }} hash="telemetry">
        <Trans>What’s sent</Trans>
      </Link>
    </Button>
  );
}

export function ToggleControl({
  checked,
  onCheckedChange,
  label,
}: {
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly label: string;
}) {
  return <Switch checked={checked} onCheckedChange={onCheckedChange} aria-label={label} />;
}

export function ConfirmOrdersControl() {
  const { i18n } = useLingui();
  const on = useConfirmBeforeOrder();
  return (
    <ToggleControl
      checked={on}
      onCheckedChange={setConfirmBeforeOrder}
      label={i18n._(msg`Confirm orders`)}
    />
  );
}

export function HideBalancesControl() {
  const { i18n } = useLingui();
  const on = useHideBalances();
  return (
    <ToggleControl
      checked={on}
      onCheckedChange={setHideBalances}
      label={i18n._(msg`Hide balances`)}
    />
  );
}

export function TradingKeyControl() {
  const { state } = useHyperliquidAuth();
  const agent = state.kind === "Ready" ? state.agentAddress : undefined;
  return (
    <span className="text-foreground text-label font-mono" data-testid="settings-trading-key-value">
      {agent ? shortenAddress(agent) : <Trans>Not enabled</Trans>}
    </span>
  );
}

export function PhoneRequestsControl() {
  const pending = usePhoneSignPending();
  return (
    <span data-testid="settings-phone-requests-value">
      {pending ? <Trans>1 waiting on your phone</Trans> : <Trans>None</Trans>}
    </span>
  );
}

export function NetworkControl() {
  return <span>{isTestnet ? <Trans>Testnet</Trans> : <Trans>Mainnet</Trans>}</span>;
}

/** 入口行：点击进现有 `bot/settings`（不内嵌，ADR-0234 §2 Agent 组）。 */
export function BotLink({ testId }: { readonly testId: string }) {
  const { locale } = useParams({ from: "/$locale" });
  return (
    <Button variant="outline" size="small" asChild>
      <Link to="/$locale/bot/settings" params={{ locale }} data-testid={testId}>
        <Trans context="open-action">Open</Trans>
      </Link>
    </Button>
  );
}

/** 「连接」入口行（ADR-0295 §2）：进 `bot/connections`。 */
export function BotConnectionsLink() {
  const { locale } = useParams({ from: "/$locale" });
  return (
    <div className="flex items-center gap-2">
      <ConnectionsAttentionBadge />
      <Button variant="outline" size="small" asChild>
        <Link
          to="/$locale/bot/connections"
          params={{ locale }}
          data-testid="settings-bot-connections-link"
        >
          <Trans context="open-action">Open</Trans>
        </Link>
      </Button>
    </div>
  );
}

/** 「Skills」入口行（ADR-0307 §11，紧跟连接）：进 `bot/skills`。 */
export function BotSkillsLink() {
  const { locale } = useParams({ from: "/$locale" });
  return (
    <Button variant="outline" size="small" asChild>
      <Link to="/$locale/bot/skills" params={{ locale }} data-testid="settings-bot-skills-link">
        <Trans context="open-action">Open</Trans>
      </Link>
    </Button>
  );
}

export function ApiWalletsLink() {
  const { locale } = useParams({ from: "/$locale" });
  return (
    <Button variant="outline" size="small" asChild>
      <Link to="/$locale/api-wallets" params={{ locale }} data-testid="settings-api-wallets-link">
        <Trans>Manage</Trans>
      </Link>
    </Button>
  );
}
