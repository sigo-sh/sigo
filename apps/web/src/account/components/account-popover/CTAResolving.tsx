/**
 * Resolving CTA（过渡态）——链上就绪解析在飞（首刷 / 重试 / 刚批完待收敛）。
 *
 * 显示 spinner 文案 + 重试入口（refresh 失败后可手动复核）。承接旧 CTAConnected 的 UI 位：
 * 旧 `Connected` 态不可达已删（ADR-0055），本态由「master 在场 + 裁决未落地」真实触达。
 */
import { Trans } from "@lingui/react/macro";

import type { SessionState } from "@sigla/account";
import { Button } from "@sigla/uikit/ui/button";

import { Logout } from "../Logout";
import { PopoverFrame } from "./shared/PopoverFrame";

interface Props {
  state: Extract<SessionState, { kind: "Resolving" }>;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

export function CTAResolving({ state, refresh, logout }: Props) {
  const handleRetry = () => {
    void refresh();
  };

  return (
    <PopoverFrame
      address={state.masterAddress}
      statusDot="yellow"
      footer={<Logout dataTestId="account-popover-disconnect" onClick={logout} />}
    >
      <div className="bg-card text-muted-foreground rounded-container text-label flex flex-col gap-2 p-3">
        <span className="text-foreground">
          <Trans>Checking account status…</Trans>
        </span>
        <span>
          <Trans>Checking Builder Fee authorization and agent wallet status, please wait.</Trans>
        </span>
        <Button
          type="button"
          variant="secondary"
          size="small"
          onClick={handleRetry}
          data-testid="account-popover-retry"
          className="self-start"
        >
          <Trans>Retry</Trans>
        </Button>
      </div>
    </PopoverFrame>
  );
}
