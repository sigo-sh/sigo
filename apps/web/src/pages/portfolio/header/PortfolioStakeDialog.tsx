/**
 * PortfolioStakeDialog —— Portfolio 顶栏「Stake」弹窗（SIGLA-1783，稿 web-portfolio 的 wallet dialog · stake）。
 *
 * Stake / Unstake 页签 + Validator 卡 + HYPE 金额井 + summary + 注记 + CTA。Stake 的可用额 =
 * staking 账户闲置 + spot 可动用 HYPE：不足部分先 `cDeposit`（spot → staking）再 `tokenDelegate`，
 * 用户只面对一个动作。Unstake 的可用额是该 validator 的委托量，1 天锁定未到期不可提交；
 * 解委托的 HYPE 回到 staking 账户（转回 spot 另走 Earn · Staking 的 Transfer，有 7 天排队）。
 * ⚠️ 签名活路径——testnet QA 跑通方可上生产。
 */
import { useEffect, useState } from "react";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useAccountContext, useMasterAddress, useUnconfirmedWrite } from "@sigla/account";
import { classifyWalletError, walletCapabilitiesOf } from "@sigla/account/shell";
import { ACTIVE_MARKET_DATA_DEMAND, asAddress, safeBN, withThousands } from "@sigla/shared-kernel";
import { useHyperEvmGasBalance, useRefreshSpotAccount } from "@sigla/spot";
import {
  useRefreshStakingOverview,
  useStakingOverview,
  useStakingTransfer,
  useTokenDelegate,
  useValidators,
  type StakingAmountIssue,
} from "@sigla/staking";
import {
  estimatedYearlyRewardHype,
  stakingAmountInputOf,
  stakingBalancesView,
  stakingDelegationOf,
  stakingValidatorOptionViews,
} from "@sigla/staking/shell";
import { formatWriteError } from "@sigla/trading-kernel/headless";
import { cn } from "@sigla/uikit";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatDialogContent } from "@sigla/uikit/ui/flat";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@sigla/uikit/ui/select";
import { submitToast } from "@sigla/uikit/ui/submit-toast";
import { Tabs, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { PhoneAppHandoff } from "@/account/components/paired-phone/PhoneAppHandoff";
import {
  fundingAmountPresets,
  FundingAmountWell,
  FundingCta,
  FundingNote,
  FundingSummary,
} from "@/pages/funding";
import { useLocaleLang } from "@/platform/i18n/localeStore";
import { UnconfirmedWriteNotice } from "@/platform/wallet/UnconfirmedWriteNotice";

const WELL_CLASS = "bg-fill-2 border-input-well-edge rounded-container border";
const SUBMITTED = Symbol("portfolio-stake-submitted");

function issueText(
  i18n: I18n,
  issue: StakingAmountIssue | null,
  attempted: boolean,
): string | null {
  if (issue === "exceeds-maximum") return i18n._(msg`Exceeds available balance`);
  if (!attempted) return null;
  if (issue === "below-minimum") return i18n._(msg`Amount is below the minimum`);
  return null;
}

function stakeCtaText(i18n: I18n, verb: "Stake" | "Unstake", amount: string): string {
  return verb === "Stake" ? i18n._(msg`Stake ${amount} HYPE`) : i18n._(msg`Unstake ${amount} HYPE`);
}

export function PortfolioStakeDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const locale = useLocaleLang();
  // 弹窗寿命很短：打开时取一次「现在」判 1 天锁定即可，不挂定时器。
  const [now] = useState(() => Date.now());
  const { masterWallet } = useAccountContext();
  const { canSignStakingActions } = walletCapabilitiesOf(masterWallet);
  const masterAddress = useMasterAddress();
  const address = masterAddress ? asAddress(masterAddress.toLowerCase()) : undefined;
  // 配对手机签不了 staking（不在 SIGN_REQUEST_KINDS）⇒ 交接态，不渲染必失败 CTA（SIGLA-1800）。
  const phoneHandoff = masterWallet !== null && !canSignStakingActions;

  const validators = useValidators(ACTIVE_MARKET_DATA_DEMAND);
  const overview = useStakingOverview(address, ACTIVE_MARKET_DATA_DEMAND);
  const spotHype = useHyperEvmGasBalance(address, ACTIVE_MARKET_DATA_DEMAND);
  const refreshSpot = useRefreshSpotAccount(address);
  const refreshOverview = useRefreshStakingOverview();
  const transfer = useStakingTransfer();
  const delegate = useTokenDelegate();
  const unconfirmedWrite = useUnconfirmedWrite();

  const [tab, setTab] = useState<"stake" | "unstake">("stake");
  const [validatorAddress, setValidatorAddress] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [attempted, setAttempted] = useState(false);

  // 打开即拉一次最新委托：overview staleTime=0 但不自带轮询（同 Earn StakeDialog，SIGLA-1373）。
  useEffect(() => {
    void refreshOverview();
  }, [refreshOverview]);

  const unstaking = tab === "unstake";
  const validatorList = validators.data ?? [];
  const delegations = overview.data?.delegations ?? [];
  const { balances, totalStakedText } = stakingBalancesView({
    spotAvailableHype: spotHype?.toFixed(),
    summary: overview.data?.summary,
  });
  // 预测 APR 取 week 窗口（Earn 表默认口径），由候选项一并给出。
  const options = stakingValidatorOptionViews(validatorList, delegations, unstaking, locale);
  // 当前选中不在候选里（切到 Unstake 后该 validator 无委托）时回落到首项。
  const selectedOption =
    options.find(
      (option) => option.validator.address.toLowerCase() === validatorAddress?.toLowerCase(),
    ) ?? options[0];
  const selected = selectedOption?.validator;
  const { delegation, isLocked } = stakingDelegationOf({
    validators: validatorList,
    delegations,
    validator: selected?.address ?? null,
    unstaking,
    nowMs: now,
  });

  const stakeCapacity = safeBN(balances.availableToStakeHype).plus(
    safeBN(balances.availableToTransferHype),
  );
  const available = unstaking ? safeBN(delegation?.amountHype ?? "0") : stakeCapacity;
  const trimmed = amount.trim();
  const amountInput = stakingAmountInputOf(trimmed, available);
  const { maximum, issue } = amountInput;
  const pending = transfer.isPending || delegate.isPending;
  const blocked =
    pending || unconfirmedWrite.unconfirmed || selected === undefined || isLocked || issue !== null;

  const aprPct = selectedOption?.weekAprPct ?? null;
  const yearlyReward = issue !== null ? null : estimatedYearlyRewardHype(trimmed, aprPct);
  const commission = selected === undefined ? "N/A" : `${selected.commissionPct}%`;

  const reset = (): void => {
    setAmount("");
    setAttempted(false);
  };

  const submit = async (): Promise<void> => {
    setAttempted(true);
    if (blocked || selected === undefined) return;
    const validator = selected.address;
    const outcome = await submitToast({
      loading: t`Submitting…`,
      run: async () => {
        // 先把 spot 里不足的部分搬进 staking 账户（cDeposit），再委托。
        const shortfall = safeBN(trimmed).minus(safeBN(balances.availableToStakeHype));
        if (!unstaking && shortfall.isGreaterThan(0)) {
          await transfer.mutateAsync({
            hype: shortfall.toFixed(amountInput.decimals),
            toStaking: true,
          });
        }
        await delegate.mutateAsync({ validator, hype: trimmed, isUndelegate: unstaking });
        return SUBMITTED;
      },
      resolve: () => ({
        tone: "success",
        message: unstaking ? t`Unstaked successfully` : t`Staked successfully`,
      }),
      resolveError: (error) =>
        classifyWalletError(error) === "userRejected"
          ? null
          : unconfirmedWrite.resolveError(
              error,
              formatWriteError(
                error,
                i18n,
                unstaking ? msg`Failed to unstake` : msg`Failed to stake`,
              ),
            ),
    });
    if (outcome !== SUBMITTED) return;
    try {
      await Promise.all([refreshOverview(), refreshSpot()]);
    } catch {
      // 回读失败不改变写的既成事实；WS 帧 / 下一轮 HTTP 兜底。
    }
    onOpenChange(false);
  };

  const ctaLabel = pending
    ? t`Confirming…`
    : trimmed === "" || issue === "empty" || issue === "nan"
      ? t`Enter an amount`
      : issue === "exceeds-maximum"
        ? t`Insufficient balance`
        : stakeCtaText(i18n, unstaking ? "Unstake" : "Stake", trimmed);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next);
      }}
    >
      <FlatDialogContent data-testid="portfolio-stake-dialog">
        <DialogHeader>
          <DialogTitle>{t`Stake HYPE`}</DialogTitle>
          <DialogDescription>
            {t`Delegate HYPE to a validator to earn staking rewards.`}
          </DialogDescription>
        </DialogHeader>

        {phoneHandoff ? (
          <PhoneAppHandoff address={masterAddress} testId="portfolio-stake-phone-handoff">
            {t`Staking and unstaking need a signature this browser session cannot send.`}
          </PhoneAppHandoff>
        ) : (
          <div className="flex flex-col gap-2.5">
            <div className="border-border -mt-1 border-b">
              <Tabs
                value={tab}
                onValueChange={(next) => {
                  if (next === "stake" || next === "unstake") {
                    setTab(next);
                    reset();
                  }
                }}
              >
                <TabsList variant="trade" className="border-b-0">
                  <TabsTrigger value="stake">{t`Stake`}</TabsTrigger>
                  <TabsTrigger value="unstake">{t`Unstake`}</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-muted-foreground text-label leading-4">{t`Validator`}</span>
              <Select
                value={selected?.address ?? ""}
                disabled={pending || options.length === 0}
                onValueChange={(next) => {
                  setValidatorAddress(next);
                  reset();
                }}
              >
                <SelectTrigger
                  aria-label={t`Validator`}
                  data-testid="portfolio-stake-validator"
                  className={cn(
                    WELL_CLASS,
                    "hover:bg-fill-2 data-[state=open]:bg-fill-2 h-auto w-full gap-3 py-0 pr-3.5 pl-0 text-left whitespace-normal shadow-none",
                  )}
                >
                  <span className="flex min-w-0 flex-1 flex-col py-[11px] pl-3.5">
                    <span className="text-label truncate leading-5 font-bold">
                      {selected?.name ?? t`No validator available`}
                    </span>
                    {selected !== undefined && (
                      <span className="text-muted-foreground text-label leading-4 tabular-nums">
                        {validatorMeta(i18n, selectedOption?.weekAprText ?? "", commission)}
                      </span>
                    )}
                  </span>
                </SelectTrigger>
                <SelectContent
                  align="start"
                  className="max-h-[min(22.5rem,var(--radix-select-content-available-height))] w-(--radix-select-trigger-width)"
                  disableMobileSheet
                >
                  {options.map(({ validator, weekAprText }) => (
                    <SelectItem
                      key={validator.address}
                      value={validator.address}
                      className="h-auto py-2"
                    >
                      <span className="flex flex-col">
                        <span className="text-label leading-[18px] font-bold">
                          {validator.name}
                        </span>
                        <span className="text-muted-foreground text-label leading-4 tabular-nums">
                          {validatorMeta(i18n, weekAprText, `${validator.commissionPct}%`)}
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <FundingAmountWell
              value={amount}
              onChange={(next) => {
                setAmount(next);
                setAttempted(false);
              }}
              symbol="HYPE"
              presets={fundingAmountPresets(maximum, amountInput.decimals, t`Max`)}
              available={amountInput.maximumText}
              error={issueText(i18n, issue, attempted)}
              decimals={amountInput.decimals}
              testId="portfolio-stake-amount"
            />

            <FundingSummary
              rows={[
                {
                  label: t`Currently staked`,
                  value: totalStakedText,
                },
                { label: t`Est. APR`, value: selectedOption?.weekAprText ?? "N/A" },
                { label: t`Validator commission`, value: commission },
                unstaking
                  ? { label: t`Unstaked HYPE goes to`, value: t`Staking balance`, strong: true }
                  : {
                      label: t`Est. yearly reward`,
                      value:
                        yearlyReward === null
                          ? "—"
                          : `${withThousands(yearlyReward.toFixed())} HYPE`,
                      strong: true,
                    },
              ]}
            />

            <FundingNote>
              {unstaking
                ? t`Unstaked HYPE returns to your staking balance. Moving it back to spot takes 7 days.`
                : t`The staking lockup period is 1 day. Newly staked HYPE can be unstaked after that.`}
            </FundingNote>
            {isLocked && delegation !== undefined && (
              <p className="text-muted-foreground text-label" data-testid="staking-lockup-notice">
                {lockupText(i18n, new Date(delegation.lockedUntilMs).toLocaleString(locale))}
              </p>
            )}
            {unconfirmedWrite.unconfirmed && <UnconfirmedWriteNotice />}

            <FundingCta
              type="button"
              loading={pending}
              disabled={blocked}
              data-testid="portfolio-stake-submit"
              onClick={() => void submit()}
            >
              {ctaLabel}
            </FundingCta>
          </div>
        )}
      </FlatDialogContent>
    </Dialog>
  );
}

function validatorMeta(i18n: I18n, apr: string, commission: string): string {
  return i18n._(msg`APR ${apr} · Commission ${commission}`);
}

function lockupText(i18n: I18n, until: string): string {
  return i18n._(
    msg`Unstaking is disabled for a lockup period after each staking. You can unstake after ${until}.`,
  );
}
