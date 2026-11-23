/**
 * WrongRole CTA。
 *
 * HL 协议 `/info userRole` 返回 'agent' / 'vault' / 'subAccount' 时阻止任何交易行为，
 * 仅允许断开重新选钱包（PRD §D4）。多签用户（`userToMultiSigSigners` 非 null，SIGLA-1391）同走此门，
 * 但「切回 master wallet」对其不可执行，给专门文案。
 */
import { Trans } from "@lingui/react/macro";

import type { SessionState } from "@sigla/account";

import { Logout } from "../Logout";
import { PopoverFrame } from "./shared/PopoverFrame";

const ROLE_LABEL: Record<"agent" | "vault" | "subAccount", string> = {
  agent: "agent wallet",
  vault: "vault",
  subAccount: "subaccount",
};

interface Props {
  state: Extract<SessionState, { kind: "WrongRole" }>;
  logout: () => Promise<void>;
}

export function CTAWrongRole({ state, logout }: Props) {
  const role = state.role;
  if (role === "multiSig") {
    return (
      <PopoverFrame
        address={state.address}
        statusDot="red"
        footer={<Logout dataTestId="account-popover-disconnect" onClick={logout} />}
      >
        <div
          className="bg-card text-muted-foreground rounded-container text-label flex flex-col gap-2 p-3"
          data-testid="account-popover-multisig"
        >
          <span className="text-short">
            <Trans>Multi-Sig Account</Trans>
          </span>
          <span>
            <Trans>
              This account is a Hyperliquid multi-sig user, so every action must be submitted
              through multi-sig. Sigla does not support multi-sig trading yet — manage it on the
              official Hyperliquid Multi-Sig page, or convert it back to a regular user and
              reconnect.
            </Trans>
          </span>
        </div>
      </PopoverFrame>
    );
  }

  return (
    <PopoverFrame
      address={state.address}
      statusDot="red"
      footer={<Logout dataTestId="account-popover-disconnect" onClick={logout} />}
    >
      <div className="bg-card text-muted-foreground rounded-container text-label flex flex-col gap-2 p-3">
        <span className="text-short">
          <Trans>Wallet Role Error</Trans>
        </span>
        <span>
          <Trans>
            This wallet is detected as {ROLE_LABEL[role]} and cannot be used for trading. Switch to
            your master wallet and reconnect.
          </Trans>
        </span>
      </div>
    </PopoverFrame>
  );
}
