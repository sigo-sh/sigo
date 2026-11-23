import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useNavigate, useSearch } from "@tanstack/react-router";

import { useMasterAddress } from "@sigla/account";
import { useEarnLendingOverview } from "@sigla/lending";
import { calculateEarnOverview } from "@sigla/portfolio/shell";
import { ACTIVE_MARKET_DATA_DEMAND, asAddress, safeBN } from "@sigla/shared-kernel";
import { useSpotMarkets, useSpotMid, useSpotTokenDirectory } from "@sigla/spot";
import { useStakingEarnTotals } from "@sigla/staking";
import { Button } from "@sigla/uikit/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";
import { useVaultEquities, useVaultsAllTimePnl } from "@sigla/vaults";

import { DashboardTemplate } from "@/layout/templates/DashboardTemplate";
import { useNavigate as useAppNavigate } from "@/platform/routing/useNavigate";

import { EarnOverviewStrip } from "./EarnOverviewStrip";
import { DEFAULT_EARN_TAB, EARN_TABS, isEarnTab, type EarnTab } from "./earnSearch";
import { LendTab } from "./lend/LendTab";
import { StakingTab } from "./staking/overview/StakingTab";
import { CreateVaultDialog } from "./vaults/browse/CreateVaultDialog";
import { VaultsTab } from "./vaults/browse/VaultsTab";

/** HYPE 的 USD 估值价：HyperEVM gas token 的 BASE/USDC 市场中间价；无市场 = undefined。 */
function useHypeUsd() {
  const directory = useSpotTokenDirectory(ACTIVE_MARKET_DATA_DEMAND);
  const gasToken = directory.hyperEvmGasToken;
  const mid = useSpotMid(
    gasToken === undefined ? null : (directory.usdcMarketFor(gasToken.index) ?? null),
  );
  return mid === null ? undefined : safeBN(mid);
}

export function EarnPage() {
  const { t } = useLingui();
  const search = useSearch({ from: "/$locale/earn" });
  const navigate = useNavigate({ from: "/$locale/earn" });
  const openPath = useAppNavigate();
  const tab = search.tab ?? DEFAULT_EARN_TAB;
  // 创建状态上提到页级：按钮在 PageHeader actions，弹窗跟页走（稿 web-earn：vaults 页头动作 Create Vault）
  const [createVaultOpen, setCreateVaultOpen] = useState(false);
  const masterAddress = useMasterAddress();
  const address = masterAddress ? asAddress(masterAddress.toLowerCase()) : undefined;

  const vaultEquities = useVaultEquities(address, ACTIVE_MARKET_DATA_DEMAND);
  const staking = useStakingEarnTotals(address, ACTIVE_MARKET_DATA_DEMAND);
  const hypeUsd = useHypeUsd();
  const vaultsPnl = useVaultsAllTimePnl(address, ACTIVE_MARKET_DATA_DEMAND);
  const spotMarkets = useSpotMarkets(ACTIVE_MARKET_DATA_DEMAND);
  const lend = useEarnLendingOverview({
    accountAddress: masterAddress,
    interestAddress: address,
    demand: ACTIVE_MARKET_DATA_DEMAND,
    tokens: spotMarkets.tokens,
  });

  const overview = calculateEarnOverview({
    vaultEquitiesUsd: vaultEquities.data?.map((equity) => equity.equityUsd),
    stakingHype: staking.stakingHype,
    hypeUsd,
    lendSuppliedUsd: lend.suppliedUsd,
    vaultsAllTimePnlUsd: vaultsPnl.data,
    stakingRewardsHype: staking.rewardsHype,
    lendEarnedUsd: lend.earnedUsd,
  });

  const tabLabels: Readonly<Record<EarnTab, string>> = {
    vaults: t`Vaults`,
    staking: t`Staking`,
    lend: t`Lend`,
  };

  return (
    <DashboardTemplate
      data-testid="earn-shell"
      title={
        <span data-testid="earn-page-title">
          <Trans>Earn</Trans>
        </span>
      }
      actions={
        tab === "vaults" && (
          <Button
            type="button"
            size="small"
            variant="primary"
            data-testid="vault-create-open"
            onClick={() => setCreateVaultOpen(true)}
          >
            <Trans>Create Vault</Trans>
          </Button>
        )
      }
      stats={address !== undefined && <EarnOverviewStrip overview={overview} />}
      tabs={
        <Tabs
          value={tab}
          onValueChange={(value) => {
            if (isEarnTab(value)) void navigate({ search: { tab: value }, replace: true });
          }}
        >
          <TabsList variant="line" aria-label={t`Earn category`}>
            {EARN_TABS.map((value) => (
              <TabsTrigger key={value} value={value} data-testid={`earn-tab-${value}`}>
                {tabLabels[value]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      }
    >
      <CreateVaultDialog open={createVaultOpen} onOpenChange={setCreateVaultOpen} />
      {tab === "vaults" ? (
        <VaultsTab onOpenVault={(vault) => openPath(`/vaults/${encodeURIComponent(vault.id)}`)} />
      ) : tab === "staking" ? (
        <StakingTab />
      ) : (
        <LendTab />
      )}
    </DashboardTemplate>
  );
}
