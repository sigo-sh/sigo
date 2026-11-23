/**
 * Wallet readonly section。
 *
 * 展示 `SessionState`（ADR-0055）当前值：master / agent 双地址 + 描述文案。
 * 普通断开 / 重连走 Header AccountPopover；外部钱包可在本区块显式清除浏览器本地 agent。
 */
import type { ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import type { SessionState } from "@sigla/account";
import { shortenAddress } from "@sigla/shared-kernel";
import { SettingsGroup, SettingsRow, SettingsSection } from "@sigla/uikit";

import { useHyperliquidAuth } from "@/platform/auth";

import { DisconnectAndClearAgent } from "./DisconnectAndClearAgent";

function stateLabel(state: SessionState): ReactNode {
  switch (state.kind) {
    case "Initializing":
      return <Trans>Loading wallet</Trans>;
    case "SignedOut":
      return <Trans>Not connected</Trans>;
    case "Preparing":
      return <Trans>Preparing account</Trans>;
    case "WrongRole":
      return <Trans>Wrong wallet role (not master)</Trans>;
    case "Resolving":
      return <Trans>Connected, checking account status</Trans>;
    case "NeedsApproval":
      return state.missing.includes("agent") ? (
        <Trans>Master wallet needs to approve agent</Trans>
      ) : (
        <Trans>Master wallet needs to approve Builder Fee</Trans>
      );
    case "Ready":
      return <Trans>Ready</Trans>;
  }
}

function readMaster(state: SessionState): string | undefined {
  switch (state.kind) {
    case "Initializing":
    case "SignedOut":
    case "Preparing":
      return undefined;
    case "WrongRole":
      return state.address;
    case "Resolving":
    case "NeedsApproval":
    case "Ready":
      return state.masterAddress;
  }
}

function readAgent(state: SessionState): string | undefined {
  switch (state.kind) {
    case "NeedsApproval":
      return state.agentAddress ?? undefined;
    case "Ready":
      return state.agentAddress;
    default:
      return undefined;
  }
}

export function WalletSection() {
  const { state, canClearLocalAgent, disconnectAndClearLocalAgent } = useHyperliquidAuth();
  const master = readMaster(state);
  const agent = readAgent(state);

  return (
    <SettingsSection title={<Trans>Wallet</Trans>} data-testid="settings-wallet-section">
      <SettingsGroup>
        <SettingsRow label={<Trans>Status</Trans>}>
          <span className="text-body-lg text-foreground">{stateLabel(state)}</span>
        </SettingsRow>
        <SettingsRow label={<Trans>Master Wallet</Trans>}>
          <span className="text-foreground text-label font-mono">
            {master ? shortenAddress(master) : "—"}
          </span>
        </SettingsRow>
        <SettingsRow label={<Trans>Agent Wallet</Trans>}>
          <span className="text-foreground text-label font-mono">
            {agent ? shortenAddress(agent) : "—"}
          </span>
        </SettingsRow>
        <div className="p-panel-p">
          <p className="text-muted-foreground text-label">
            <Trans>
              Disconnect / switch wallets from the account menu in the top-right corner.
            </Trans>
          </p>
          {canClearLocalAgent && (
            <DisconnectAndClearAgent onDisconnectAndClear={disconnectAndClearLocalAgent} />
          )}
        </div>
      </SettingsGroup>
    </SettingsSection>
  );
}
