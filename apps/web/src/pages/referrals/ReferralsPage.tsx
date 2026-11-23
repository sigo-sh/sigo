import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { AlertTriangle } from "lucide-react";

import { useMasterAddress, useTradingWriteEntryAction } from "@sigla/account";
import { useClaimRewardsAction, useReferral, useReferralTables } from "@sigla/referrals";
import { ACTIVE_MARKET_DATA_DEMAND, asAddress, formatOfficialUsd } from "@sigla/shared-kernel";
import { useRefreshSpotAccount } from "@sigla/spot";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { runWithWriteFeedback } from "@/account/components/account-activity/writeFeedback";
import { SettingsTemplate } from "@/layout/templates/SettingsTemplate";
import { useLocaleLang } from "@/platform/i18n/localeStore";

import { CreateCodeDialog } from "./CreateCodeDialog";
import { EnterCodeDialog } from "./EnterCodeDialog";
import { LegacyRewardHistoryTable } from "./LegacyRewardHistoryTable";
import { ReferralsTable } from "./ReferralsTable";

function StatCard({
  label,
  value,
}: {
  readonly label: React.ReactNode;
  readonly value: string;
}): React.ReactElement {
  return (
    <div className="bg-card rounded-container p-3">
      <div className="text-muted-foreground text-body-lg">{label}</div>
      <div className="text-foreground text-display-sm mt-3 font-mono tabular-nums">{value}</div>
    </div>
  );
}

const NO_VALUE = "--";

/**
 * `/referrals` 整页（SIGLA-1364 读模型 + SIGLA-1388 三写动作）。Enter / Create 开弹窗，弹窗内的提交
 * 按钮才是门控写动作；Claim Rewards 直接是写动作（官方 Claimable=$0 仍可点，HL 拒绝时透传 toast）。
 */
export function ReferralsPage(): React.ReactElement {
  const locale = useLocaleLang();
  const masterAddress = useMasterAddress();
  const address = masterAddress ? asAddress(masterAddress.toLowerCase()) : undefined;

  const { t } = useLingui();
  const [dialog, setDialog] = useState<"enter" | "create" | undefined>(undefined);
  const referral = useReferral(address, ACTIVE_MARKET_DATA_DEMAND);
  // 弹窗入口只裁决写意图门：未登录 / 未 Enable Trading 点击先拉起对应门 UI，门开了才开弹窗（ADR-0108 A7）。
  const entryAction = useTradingWriteEntryAction();
  const claimAction = useClaimRewardsAction({
    refreshSpotBalances: useRefreshSpotAccount(address),
  });

  const overview = referral.data;
  const {
    referralSort,
    legacySort,
    sortedRows,
    sortedLegacyRows,
    toggleReferralSort: onReferralSort,
    toggleLegacySort: onLegacySort,
  } = useReferralTables(overview);

  const openDialog = async (kind: "enter" | "create"): Promise<void> => {
    const outcome = await entryAction.run();
    if (outcome.ran) setDialog(kind);
  };

  const claim = (): void => {
    void runWithWriteFeedback(claimAction, {
      success: (result) =>
        result.status === "success"
          ? { tone: "success", message: t`Rewards claimed` }
          : { tone: "error", message: result.error },
      error: (error: unknown) => (error instanceof Error ? error.message : String(error)),
    });
  };

  return (
    <SettingsTemplate
      title={t`Referrals`}
      data-testid="referrals-page"
      actions={
        <>
          <Button
            type="button"
            variant="secondary"
            disabled={entryAction.disabled || (address !== undefined && overview === undefined)}
            data-testid="referrals-enter-code"
            onClick={() => void openDialog("enter")}
          >
            <Trans>Enter Code</Trans>
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={entryAction.disabled || (address !== undefined && overview === undefined)}
            data-testid="referrals-create-code"
            onClick={() => void openDialog("create")}
          >
            <Trans>Create Code</Trans>
          </Button>
          <Button
            type="button"
            disabled={claimAction.disabled}
            loading={claimAction.isPending}
            data-testid="referrals-claim-rewards"
            onClick={claim}
          >
            <Trans>Claim Rewards</Trans>
          </Button>
        </>
      }
    >
      <p className="text-muted-foreground text-body-lg">
        <Trans>Refer users to earn rewards.</Trans>{" "}
        <a
          href="https://hyperliquid.gitbook.io/hyperliquid-docs/referrals"
          target="_blank"
          rel="noreferrer"
          className="hover:underline"
        >
          <Trans>Learn more about referrals</Trans>
        </a>
      </p>

      {referral.isPending && address !== undefined && (
        <div
          role="status"
          aria-labelledby="referrals-loading-label"
          className="grid gap-2 sm:grid-cols-3"
        >
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <span id="referrals-loading-label" className="sr-only">
            <Trans>Loading referrals</Trans>
          </span>
        </div>
      )}

      {referral.isError && (
        <Alert variant="destructive" role="alert">
          <AlertTriangle />
          <AlertTitle>
            <Trans>Referral data unavailable</Trans>
          </AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <Trans>Check your connection and try again.</Trans>
            <Button type="button" size="small" onClick={() => void referral.refetch()}>
              <Trans>Retry</Trans>
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-2 sm:grid-cols-3">
        <StatCard
          label={<Trans>Traders Referred</Trans>}
          value={overview === undefined ? NO_VALUE : String(overview.stats.tradersReferred)}
        />
        <StatCard
          label={<Trans>Rewards Earned</Trans>}
          value={
            overview === undefined ? NO_VALUE : formatOfficialUsd(overview.stats.rewardsEarned)
          }
        />
        <StatCard
          label={<Trans>Claimable Rewards</Trans>}
          value={
            overview === undefined ? NO_VALUE : formatOfficialUsd(overview.stats.claimableRewards)
          }
        />
      </div>

      <Tabs defaultValue="referrals" className="flex min-h-0 flex-col gap-2">
        <TabsList>
          <TabsTrigger value="referrals" data-testid="referrals-tab-referrals">
            <Trans>Referrals</Trans>
          </TabsTrigger>
          <TabsTrigger value="legacy" data-testid="referrals-tab-legacy">
            <Trans>Legacy Reward History</Trans>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="referrals">
          <ReferralsTable
            rows={sortedRows}
            sort={referralSort}
            onSortChange={onReferralSort}
            locale={locale}
          />
        </TabsContent>
        <TabsContent value="legacy">
          <LegacyRewardHistoryTable
            rows={sortedLegacyRows}
            sort={legacySort}
            onSortChange={onLegacySort}
            locale={locale}
          />
        </TabsContent>
      </Tabs>

      {dialog === "enter" && overview !== undefined && (
        <EnterCodeDialog availability={overview.enterCode} onClose={() => setDialog(undefined)} />
      )}
      {dialog === "create" && overview !== undefined && (
        <CreateCodeDialog state={overview.state} onClose={() => setDialog(undefined)} />
      )}

      {address === undefined && (
        <p data-testid="referrals-signed-out-hint" className="text-muted-foreground text-body-lg">
          <Trans>Connect a wallet to view your referrals.</Trans>
        </p>
      )}
    </SettingsTemplate>
  );
}
