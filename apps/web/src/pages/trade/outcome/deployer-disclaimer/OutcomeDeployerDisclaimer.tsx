/**
 * OutcomeDeployerDisclaimer —— HIP-4 Deployer Disclaimer（SIGLA-978）。
 *
 * 触发：outcome 交易页当前 outcome 带 **Venue**（第三方 permissionless 部署），且本浏览器尚未
 * 确认过。协议自发、无 venue 的 Recurring 不弹；记忆全局一次（FINDINGS §2）。
 *
 * 阻断式交互（无 X、Esc / backdrop 不关）见共用外壳 `DeployerDisclaimerDialog`。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { useActiveOutcomeMarket } from "@sigla/outcome";
import { HL_TERMS_OF_USE_URL } from "@sigla/perps/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import { useNavigate } from "@/platform/routing/useNavigate";

import { DeployerDisclaimerDialog } from "../../DeployerDisclaimerDialog";
import { useHip4DisclaimerAcknowledgement } from "./hip4DisclaimerAcknowledgement";

export function OutcomeDeployerDisclaimer(): JSX.Element | null {
  const { market } = useActiveOutcomeMarket(ACTIVE_MARKET_DATA_DEMAND);
  const [acknowledged, acknowledge] = useHip4DisclaimerAcknowledgement();

  if (acknowledged || market?.slot.venue === undefined) return null;
  return <Hip4DisclaimerDialog onConfirm={acknowledge} />;
}

function Hip4DisclaimerDialog({ onConfirm }: { readonly onConfirm: () => void }): JSX.Element {
  const navigate = useNavigate();

  return (
    <DeployerDisclaimerDialog
      testId="hip4-deployer-disclaimer"
      title={<Trans>HIP-4 Deployer Disclaimer</Trans>}
      backLabel={<Trans>Back to Outcomes</Trans>}
      onBack={() => navigate("/markets?tab=outcome")}
      onConfirm={onConfirm}
    >
      <p>
        <Trans>
          You are viewing outcome markets deployed independently and permissionlessly by a
          third-party on Hyperliquid. These markets are surfaced based on onchain activity and are
          not reviewed, verified, or approved.
        </Trans>
      </p>
      <p>
        <Trans>
          Trading in these markets may involve elevated risk, including low liquidity, high
          volatility, incomplete documentation, imperfect settlement or resolution criteria, and
          outcome determination by a resolution source or oracle that may be delayed, disputed or
          incorrect. You should carefully assess the risks and understand how each market works
          before proceeding. Refer to the deployer’s documentation (as available) and the{" "}
          <a
            href={HL_TERMS_OF_USE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-foreground underline"
          >
            Terms of Use
          </a>{" "}
          for more information.
        </Trans>
      </p>
    </DeployerDisclaimerDialog>
  );
}
