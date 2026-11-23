import { useState } from "react";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowLeftRight } from "lucide-react";

import { useMasterAddress, useUnconfirmedWrite } from "@sigla/account";
import { classifyWalletError } from "@sigla/account/shell";
import { ACTIVE_MARKET_DATA_DEMAND, asAddress } from "@sigla/shared-kernel";
import { useHyperEvmGasBalance, useRefreshSpotAccount } from "@sigla/spot";
import {
  useRefreshStakingOverview,
  useStakingOverview,
  useStakingTransfer,
  useTokenDelegate,
  useValidators,
  type StakingTransferIntent,
  type TokenDelegateIntent,
} from "@sigla/staking";
import { stakingBalancesView, stakingHeadlineOf } from "@sigla/staking/shell";
import { formatWriteError } from "@sigla/trading-kernel/headless";
import { useIsMobile } from "@sigla/uikit/hooks/use-mobile";
import { Button } from "@sigla/uikit/ui/button";
import { submitToast } from "@sigla/uikit/ui/submit-toast";

import { useLocaleLang } from "@/platform/i18n/localeStore";

import { StakeDialog } from "./StakeDialog";
import { StakingSummaryCards } from "./StakingSummaryCards";
import { TransferHypeDialog } from "./TransferHypeDialog";
import { ValidatorPerformancePanel } from "./ValidatorPerformancePanel";

/**
 * 「写提交成功」的显式哨兵。
 *
 * 不能拿 `submitToast` 的返回值是否 `undefined` 当判据：它的签名是 `T | undefined`，
 * 而 mutation 的 `T` 本身就可能是 `undefined` —— 那样成功会被误判成失败，弹窗关不掉。
 */
const SUBMITTED = Symbol("staking-submitted");

type DialogState =
  | { readonly kind: "closed" }
  | { readonly kind: "transfer" }
  | { readonly kind: "stake"; readonly validator: string | null }
  | { readonly kind: "unstake"; readonly validator: string | null };

/**
 * Earn · Staking tab 装配(ADR-0107 D1 原为独立一级路由,ADR-0214 §2 收编为 Earn 的 tab)。
 *
 * **写路径不挂 Enable Trading 门**(D2):`cDeposit` / `cWithdraw` / `tokenDelegate` 是
 * user-signed EIP-712,协议上由 master 钱包直签,不经 agent、不注入 builder fee。
 * 可写判据只有一条 —— master 钱包在场。
 *
 * 跨 context 组合只发生在**壳层**(D4):「Available to Transfer」= spot HYPE 可动用额,
 * 走 `getHyperEvmGasBalance()` 定位(HyperEVM gas token 即 HYPE),不按 coin 名字符串嗅探。
 */
export function StakingTab(): React.ReactElement {
  const { t, i18n } = useLingui();
  const isMobile = useIsMobile();
  const locale = useLocaleLang();
  const masterAddress = useMasterAddress();
  const address = masterAddress ? asAddress(masterAddress.toLowerCase()) : undefined;

  const validators = useValidators(ACTIVE_MARKET_DATA_DEMAND);
  const overview = useStakingOverview(address, ACTIVE_MARKET_DATA_DEMAND);
  const spotHype = useHyperEvmGasBalance(address, ACTIVE_MARKET_DATA_DEMAND);
  const refreshSpotBalances = useRefreshSpotAccount(address);
  const refreshStakingOverview = useRefreshStakingOverview();
  const transfer = useStakingTransfer();
  const delegate = useTokenDelegate();

  const [dialog, setDialog] = useState<DialogState>({ kind: "closed" });
  const unconfirmedWrite = useUnconfirmedWrite();
  const closeDialog = (): void => {
    unconfirmedWrite.reset();
    setDialog({ kind: "closed" });
  };

  const validatorList = validators.data ?? [];
  const delegations = overview.data?.delegations ?? [];
  const validatorsState = {
    isLoading: validators.data === undefined && validators.isPending,
    isError: validators.data === undefined && validators.isError,
    onRetry: () => void validators.refetch(),
  };
  const historyState = {
    isLoading: address !== undefined && overview.data === undefined && overview.isPending,
    isError: address !== undefined && overview.data === undefined && overview.isError,
    onRetry: () => void overview.refetch(),
  };

  const { balances, hasStake } = stakingBalancesView({
    spotAvailableHype: spotHype?.toFixed(),
    summary: overview.data?.summary,
  });
  const headline = stakingHeadlineOf(validators.data, balances);

  const canWrite = masterAddress !== undefined;

  /**
   * 写落地后回读权威值。
   *
   * ⚠️ **跑在 submitToast 之外**：`refreshSpotBalances()` 读失败会 reject，若把它放进 `run` 里，
   * 一次 429 的回读失败会把「已经成交的写」渲染成红色错误 toast。toast 只对写本身负责。
   * 回读失败不致命——WS 帧或下一轮 HTTP 兜底会补上。
   */
  const refresh = async (): Promise<void> => {
    try {
      await Promise.all([refreshStakingOverview(), refreshSpotBalances()]);
    } catch {
      // 回读失败不改变写的既成事实，也不该盖掉成功 toast。
    }
  };

  const submitTransfer = async (intent: StakingTransferIntent): Promise<void> => {
    const outcome = await submitToast({
      loading: t`Submitting…`,
      run: async () => {
        await transfer.mutateAsync(intent);
        return SUBMITTED;
      },
      resolve: () => ({
        tone: "success",
        message: intent.toStaking
          ? t`Transferred to Staking Balance`
          : t`Transfer to Spot Balance initiated`,
      }),
      // 结果未确认：HL 可能已受理，弹窗留住但锁住提交，关闭重开才复位。
      // 用户拒签（钱包里取消）对齐官方：静默，不弹错误 toast（SIGLA-1371）。
      resolveError: (error) =>
        classifyWalletError(error) === "userRejected"
          ? null
          : unconfirmedWrite.resolveError(
              error,
              formatWriteError(error, i18n, msg`Failed to transfer`),
            ),
    });
    // submitToast 把异常吞成 undefined。拒签 / 提交失败时**保持弹窗打开**，
    // 否则用户刚填的金额与方向会连同错误 toast 一起消失，只能从头再来。
    if (outcome !== SUBMITTED) return;
    await refresh();
    closeDialog();
  };

  const submitDelegate = async (intent: TokenDelegateIntent): Promise<void> => {
    const outcome = await submitToast({
      loading: t`Submitting…`,
      run: async () => {
        await delegate.mutateAsync(intent);
        return SUBMITTED;
      },
      resolve: () => ({
        tone: "success",
        message: intent.isUndelegate ? t`Unstaked successfully` : t`Staked successfully`,
      }),
      resolveError: (error) =>
        classifyWalletError(error) === "userRejected"
          ? null
          : unconfirmedWrite.resolveError(
              error,
              formatWriteError(
                error,
                i18n,
                intent.isUndelegate ? msg`Failed to unstake` : msg`Failed to stake`,
              ),
            ),
    });
    if (outcome !== SUBMITTED) return;
    await refresh();
    closeDialog();
  };

  return (
    <div data-testid="staking-tab">
      <div>
        <div className="mb-4 grid items-start gap-2 lg:grid-cols-[1fr_auto]">
          <div>
            <p className="text-muted-foreground text-body max-w-[720px] leading-5">
              <Trans>
                The Hyperliquid L1 is a proof-of-stake blockchain where stakers delegate the native
                token HYPE to validators to earn staking rewards. Stakers only receive rewards when
                the validator successfully participates in consensus, so stakers should only
                delegate to reputable and trusted validators.
              </Trans>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="large"
              disabled={!canWrite}
              data-testid="staking-open-transfer"
              rightIcon={<ArrowLeftRight className="size-4" />}
              onClick={() => setDialog({ kind: "transfer" })}
            >
              <Trans>Spot / Staking Balance Transfer</Trans>
            </Button>
            {/* 官方只在已有委托时渲染 Unstake —— 零委托时这颗按钮**不存在**，不是 disabled。 */}
            {hasStake && (
              <Button
                type="button"
                variant="secondary"
                size="large"
                disabled={!canWrite}
                data-testid="staking-open-unstake"
                onClick={() => setDialog({ kind: "unstake", validator: null })}
              >
                <Trans>Unstake</Trans>
              </Button>
            )}
            <Button
              type="button"
              size="large"
              disabled={!canWrite}
              data-testid="staking-open-stake"
              onClick={() => setDialog({ kind: "stake", validator: null })}
            >
              <Trans>Stake</Trans>
            </Button>
          </div>
        </div>

        <StakingSummaryCards
          networkStakeText={headline.networkStakeText}
          yourStakeText={headline.yourStakeText}
          isAccountKnown={address === undefined || overview.data !== undefined}
          isSpotAvailableKnown={address === undefined || spotHype !== null}
          accountState={historyState}
          onTwoLines={isMobile}
          balances={balances}
        />

        <ValidatorPerformancePanel
          readStates={{ validators: validatorsState, history: historyState }}
          validators={validatorList}
          delegations={delegations}
          rewards={overview.data?.rewards ?? []}
          actions={overview.data?.actions ?? []}
          showYourStake={address !== undefined}
          onSelectValidator={
            canWrite ? (validator) => setDialog({ kind: "stake", validator }) : undefined
          }
        />
      </div>

      {dialog.kind === "transfer" && (
        <TransferHypeDialog
          open
          onOpenChange={(open) => {
            if (!open) closeDialog();
          }}
          balances={balances}
          isPending={transfer.isPending}
          unconfirmed={unconfirmedWrite.unconfirmed}
          onSubmit={submitTransfer}
        />
      )}

      {(dialog.kind === "stake" || dialog.kind === "unstake") && (
        <StakeDialog
          open
          unstaking={dialog.kind === "unstake"}
          onOpenChange={(open) => {
            if (!open) closeDialog();
          }}
          validators={validatorList}
          delegations={delegations}
          balances={balances}
          preselectedValidator={dialog.validator}
          isPending={delegate.isPending}
          unconfirmed={unconfirmedWrite.unconfirmed}
          locale={locale}
          onSubmit={submitDelegate}
        />
      )}
    </div>
  );
}
