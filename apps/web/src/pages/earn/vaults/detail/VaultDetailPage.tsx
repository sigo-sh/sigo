import { Trans, useLingui } from "@lingui/react/macro";
import { AlertTriangle, ArrowLeft, Copy } from "lucide-react";

import { useAccountMode, useMasterAddress, useUnconfirmedWrite } from "@sigla/account";
import { usesUnifiedBalance } from "@sigla/account/shell";
import { useAccountSummary, useRefreshPerpsAccount } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@sigla/uikit/ui/empty";
import { submitToast } from "@sigla/uikit/ui/submit-toast";
import {
  useRefreshVaultReads,
  useVaultDetail,
  useVaultTransfer,
  type VaultTransferIntent,
} from "@sigla/vaults";
import { quantizeVaultDepositAvailableBalance } from "@sigla/vaults/shell";

import { VaultDetailContent, VaultDetailSkeleton } from "./VaultDetailContent";

interface VaultDetailPageProps {
  readonly vaultId: string;
  readonly onBack: () => void;
}

export function VaultDetailPage({ vaultId, onBack }: VaultDetailPageProps): React.ReactElement {
  const { t } = useLingui();
  const masterAddress = useMasterAddress();
  const refreshPerpsAccountReads = useRefreshPerpsAccount(masterAddress);
  const accountSummary = useAccountSummary(masterAddress, ACTIVE_MARKET_DATA_DEMAND);
  const accountMode = useAccountMode(masterAddress, ACTIVE_MARKET_DATA_DEMAND);
  const unifiedBalance = usesUnifiedBalance(accountMode.data);
  const availableDepositUsdc = quantizeVaultDepositAvailableBalance(
    accountMode.data === undefined
      ? null
      : (accountSummary.data?.maxTransferableToVaultForMode(unifiedBalance) ?? null),
  );
  const vaultDetail = useVaultDetail(vaultId, masterAddress);
  const vaultTransfer = useVaultTransfer();
  const unconfirmedWrite = useUnconfirmedWrite();
  const refreshVaultReads = useRefreshVaultReads();

  const transfer = (intent: VaultTransferIntent): void => {
    void submitToast({
      loading: t`Submitting…`,
      run: async () => {
        await vaultTransfer.mutateAsync(intent);
        await Promise.all([refreshVaultReads(), refreshPerpsAccountReads(["account"])]);
      },
      resolve: () => ({
        tone: "success",
        message: t`Transfer submitted`,
      }),
      // 结果未确认：HL 可能已受理，弹窗内锁住提交，关闭重开才复位。
      resolveError: unconfirmedWrite.resolveError,
    });
  };

  return (
    <>
      {vaultDetail.isLoading && (
        <main className="flex min-w-0 flex-1 flex-col">
          <VaultDetailSkeleton />
        </main>
      )}
      {vaultDetail.data && (
        <VaultDetailContent
          detail={vaultDetail.data}
          onBack={onBack}
          availableDepositUsdc={availableDepositUsdc}
          isTransferPending={vaultTransfer.isPending}
          isTransferUnconfirmed={unconfirmedWrite.unconfirmed}
          onTransfer={transfer}
          onTransferClose={unconfirmedWrite.reset}
        />
      )}
      {!vaultDetail.isLoading && !vaultDetail.data && (
        <main className="flex min-w-0 flex-1 flex-col">
          <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4 px-4 py-10">
            <Button
              type="button"
              variant="secondary"
              size="small"
              leftIcon={<ArrowLeft />}
              className="w-fit"
              onClick={onBack}
            >
              <Trans>Vaults</Trans>
            </Button>
            {vaultDetail.isError ? (
              <Empty className="border-border bg-card rounded-container border">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <AlertTriangle aria-label={t`Vault data unavailable`} />
                  </EmptyMedia>
                  <EmptyTitle>
                    <Trans>Vault data unavailable</Trans>
                  </EmptyTitle>
                  <EmptyDescription className="flex flex-col items-center gap-3">
                    <Trans>Check your connection and try again.</Trans>
                    <Button type="button" size="small" onClick={() => void vaultDetail.refetch()}>
                      <Trans>Retry</Trans>
                    </Button>
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <Empty className="border-border bg-card rounded-container border">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Copy aria-label={t`Vault not found`} />
                  </EmptyMedia>
                  <EmptyTitle>
                    <Trans>Vault not found</Trans>
                  </EmptyTitle>
                  <EmptyDescription>
                    <Trans>Open the vault list and choose another strategy.</Trans>
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
          </div>
        </main>
      )}
    </>
  );
}
