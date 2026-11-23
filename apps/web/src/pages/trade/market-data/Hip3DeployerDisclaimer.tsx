/**
 * Hip3DeployerDisclaimer —— HIP-3 Deployer Disclaimer（SIGLA-1233）。
 *
 * 触发：perp 交易页当前市场带 dex 前缀（`!isMainDex`），且本浏览器尚未确认过；记忆全局一次
 * （不按 dex）。阻断式交互与 HIP-4 版一致，见共用外壳 `DeployerDisclaimerDialog`；
 * 返回 = 回主 DEX 默认市场。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { useActiveMarket } from "@sigla/perps";
import { deployerDocsUrlOf, HL_TERMS_OF_USE_URL } from "@sigla/perps/shell";

import { DEFAULT_TRADE_COIN } from "@/platform/routing/appEntry";
import { useNavigate } from "@/platform/routing/useNavigate";

import { DeployerDisclaimerDialog } from "../DeployerDisclaimerDialog";
import { useHip3DisclaimerAcknowledgement } from "./hip3DisclaimerAcknowledgement";

export function Hip3DeployerDisclaimer(): JSX.Element | null {
  const market = useActiveMarket();
  const [acknowledged, acknowledge] = useHip3DisclaimerAcknowledgement();

  if (acknowledged || market === undefined || market.isMainDex || market.perpDex === null) {
    return null;
  }
  return <Hip3DisclaimerDialog dex={market.perpDex} onConfirm={acknowledge} />;
}

function Hip3DisclaimerDialog({
  dex,
  onConfirm,
}: {
  readonly dex: string;
  readonly onConfirm: () => void;
}): JSX.Element {
  const navigate = useNavigate();
  const deployerDocsUrl = deployerDocsUrlOf(dex);

  return (
    <DeployerDisclaimerDialog
      testId="hip3-deployer-disclaimer"
      title={<Trans>HIP-3 Deployer Disclaimer</Trans>}
      backLabel={<Trans context="deployer-disclaimer">Back</Trans>}
      onBack={() => navigate(`/trade/${DEFAULT_TRADE_COIN}`)}
      onConfirm={onConfirm}
    >
      <p>
        <Trans>
          You are viewing markets deployed independently and permissionlessly by a third-party on
          Hyperliquid. These markets are surfaced based on onchain activity and are not reviewed,
          verified, or approved.
        </Trans>
      </p>
      <p>
        <Trans>
          Trading in these markets may involve elevated risk, including low liquidity, high
          volatility, incomplete documentation, and increased liquidation risk. You should carefully
          assess the risks and understand how each market works before proceeding. Refer to the
          deployer’s{" "}
          <a
            href={deployerDocsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-foreground underline"
          >
            documentation
          </a>{" "}
          and the{" "}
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
