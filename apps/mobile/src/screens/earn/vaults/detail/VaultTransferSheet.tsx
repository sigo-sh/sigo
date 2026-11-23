// Vault Deposit / Withdraw sheet（SIGLA-1051）——归 Vault 详情屏持有（ADR-0233，SIGLA-1915，`VaultDetailScreen`）。
//
// 业务全走 `@sigla/vaults` 包根，与 web `DepositPanel` 同一套：可存入判定、上限（0.01 USDC 向下取）、
// 校验与锁定期统一走 `vaultTransferAmountModel`、写动作
// `useVaultTransfer`（TradingSigner agent 签 L1 `vaultTransfer`）。本原生面 Deposit 上限仍取 perps
// `availableToTrade`；Withdraw 上限取本 vault 的权威 equity。成功后刷新 vault 读与 perps 账户读。
//
// 会话：打开时绑定发起地址；持有者在换号 / 登出时收起、vault 下线时随分支卸载，body 对不上地址就不渲染表单（兜底），
// 写路径仍校验当前 TradingSigner（同 Earn `EarnActionSheet`）。反馈走统一 `useSheetSubmitFeedback`：success 请持有者
// 收起、failure 不关、输入不丢。
// 版式按设计稿 screen-vault-detail.jsx 的存取 sheet（金额框 + MAX + 可用额行），字段按 web（Est. APR /
// Lockup / Leader commission）；锁定期按官方文档分 HLP 4 天 / user vault 1 天（`lockupDays`）。
import { useState } from "react";
import { Text, View } from "react-native";
import { Plural, Trans, useLingui } from "@lingui/react/macro";

import { useAccountContext } from "@sigla/account";
import { classifyWalletError } from "@sigla/account/shell";
import { useAccountSummary, useRefreshPerpsAccount } from "@sigla/perps";
import {
  asAddress,
  formatDateTime,
  formatInputQuote,
  withThousands,
  type Address,
} from "@sigla/shared-kernel";
import { useHideBalances } from "@sigla/trade-settings";
import {
  useRefreshVaultReads,
  useVaultDetail,
  useVaultTransfer,
  type VaultDetail,
} from "@sigla/vaults";
import { vaultTransferAmountModel } from "@sigla/vaults/shell";

import { useAuthedAddress } from "../../../../platform/auth/AuthGate";
import { describeSigningPolicyRejection } from "../../../../platform/auth/signingPolicyRejection";
import { useSecondClock } from "../../../../platform/clock/useSecondClock";
import { SubmitFeedbackNotice } from "../../../../platform/feedback/SubmitFeedbackNotice";
import { useSheetSubmitFeedback } from "../../../../platform/feedback/useSheetSubmitFeedback";
import { maskBalance } from "../../../../platform/format/maskPnl";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { Button, Callout, Field, FieldError, LoadingPanel, Row, SheetHeader } from "../../../../ui";
import { admitDecimalAmountInput } from "../../decimalAmountInput";

export type VaultTransferMode = "deposit" | "withdraw";

/** 存取 sheet 的主体：动作 × 发起时的登录地址（点击时冻结）。 */
export interface VaultTransferSubject {
  readonly mode: VaultTransferMode;
  readonly address: Address;
}

interface VaultTransferSheetProps {
  readonly vaultId: string;
  readonly mode: VaultTransferMode;
  /** 发起时的登录地址；与当前地址 / master 钱包不一致即判会话失效。 */
  readonly address: Address;
  /** 提交成功后请持有者收起 sheet。 */
  readonly onClose: () => void;
}

function sameAddress(a: string | undefined, b: string): boolean {
  return a !== undefined && a.toLowerCase() === b.toLowerCase();
}

export function VaultTransferSheet({ vaultId, mode, address, onClose }: VaultTransferSheetProps) {
  const { t } = useLingui();
  const currentAddress = useAuthedAddress();
  const { masterWallet } = useAccountContext();
  const detail = useVaultDetail(vaultId, address).data;

  // 会话失效（持有者收起前的那一帧 / 兜底）：不渲染表单。
  const stale = !sameAddress(currentAddress, address) || detail === null;

  const title = mode === "deposit" ? t`Deposit` : t`Withdraw`;
  if (stale) return null;
  if (
    masterWallet === null ||
    !sameAddress(masterWallet.address, address) ||
    detail === undefined
  ) {
    return (
      <View testID="vault-transfer-sheet">
        <SheetHeader title={title} titleTestID="vault-transfer-title" />
        <LoadingPanel
          testID="vault-transfer-loading"
          label={masterWallet === null ? t`Preparing wallet…` : undefined}
        />
      </View>
    );
  }
  return (
    <VaultTransferForm
      detail={detail}
      mode={mode}
      address={address}
      title={title}
      onClose={onClose}
    />
  );
}

function VaultTransferForm({
  detail,
  mode,
  address,
  title,
  onClose,
}: {
  readonly detail: VaultDetail;
  readonly mode: VaultTransferMode;
  readonly address: Address;
  readonly title: string;
  readonly onClose: () => void;
}) {
  const { i18n, t } = useLingui();
  const hideBalances = useHideBalances();
  const refreshVaultReads = useRefreshVaultReads();
  const accountSummary = useAccountSummary(address, useScreenDemand());
  const refreshPerpsAccount = useRefreshPerpsAccount(address);
  const transfer = useVaultTransfer();
  const { feedback, submitAndClose } = useSheetSubmitFeedback(onClose);
  const [amount, setAmount] = useState("");

  const isDeposit = mode === "deposit";
  // 锁定倒计时只在 withdraw 有意义；deposit 不订阅秒钟。
  const now = useSecondClock(!isDeposit);
  const availableDepositUsdc = accountSummary.data?.availableToTrade ?? null;
  const {
    inputDecimals,
    maximum,
    minimumDepositUsd,
    issue,
    lockupUntil,
    lockupDays,
    vaultAllows,
    text,
  } = vaultTransferAmountModel({ detail, isDeposit, availableDepositUsdc, amount, nowMs: now });
  const unlockAt = lockupUntil === null ? undefined : formatDateTime(lockupUntil, i18n.locale);
  const pending = feedback.isPending;
  // 结果未确认（超时 / 断线）后锁定本次打开的 sheet，关掉重开才能再提交（SIGLA-1398 包 A）。
  const canSubmit = issue === null && !pending && !feedback.isLocked && vaultAllows;

  const edit = (next: string) => {
    if (next === amount) return;
    setAmount(next);
    feedback.reset();
  };

  const submit = () => {
    if (!canSubmit) return;
    void submitAndClose({
      run: async () => {
        await transfer.mutateAsync({
          vaultAddress: asAddress(detail.id),
          isDeposit,
          usd: amount,
        });
        await Promise.all([refreshVaultReads(), refreshPerpsAccount(["account"])]);
      },
      resolve: () => ({ tone: "success", message: t`Transfer submitted` }),
      resolveError: (error) =>
        describeSigningPolicyRejection(i18n, error) ??
        (classifyWalletError(error) === "userRejected"
          ? t`Signature request was rejected.`
          : t`Vault transfer failed. Please try again.`),
      pendingMessage: isDeposit ? t`Depositing…` : t`Withdrawing…`,
    });
  };

  const availableLabel = isDeposit
    ? t`Available`
    : t({ message: "Position", context: "vault-depositor-position" });
  const availableValue = isDeposit
    ? text.maximum === null
      ? "--"
      : maskBalance(text.maximum, hideBalances)
    : maskBalance(text.withdrawable, hideBalances);

  return (
    <View testID="vault-transfer-sheet">
      <SheetHeader title={title} titleTestID="vault-transfer-title" />
      <View className="gap-3 px-5 pb-2">
        {isDeposit && (
          <Text className="font-normal text-body leading-relaxed text-muted-foreground">
            <Trans>Deposit funds to {detail.name}.</Trans>
          </Text>
        )}
        <Field
          testID="vault-transfer-amount"
          label={isDeposit ? t`Deposit amount` : t`Withdraw amount`}
          value={amount}
          onChangeText={(raw) => edit(admitDecimalAmountInput(raw, amount, inputDecimals))}
          editable={!pending}
          inputMode="decimal"
          keyboardType="decimal-pad"
          right={
            <View className="flex-row items-center gap-2">
              <Text className="text-body font-bold text-foreground">{t`USDC`}</Text>
              <Button
                testID="vault-transfer-max"
                variant="link"
                size="regular"
                disabled={pending}
                // MAX 填回输入框走输入门（FLOOR、无千分位，能被校验读回），同 web。
                onPress={() => edit(formatInputQuote(maximum ?? 0))}
              >
                {t`MAX`}
              </Button>
            </View>
          }
        />
        <View className="-mt-1 flex-row justify-between px-0.5">
          <Text
            testID="vault-transfer-issue"
            className={`font-normal text-label ${amount !== "" && issue !== null ? "text-short" : "text-muted-foreground"}`}
          >
            {amount === "" || issue === null ? (
              availableLabel
            ) : issue === "exceeds-maximum" ? (
              isDeposit ? (
                t`Exceeds available balance`
              ) : (
                t`Exceeds your vault balance`
              )
            ) : issue === "below-deposit-minimum" ? (
              <Trans>Minimum deposit is {withThousands(minimumDepositUsd.toFixed())} USDC.</Trans>
            ) : (
              t`Enter a valid amount`
            )}
          </Text>
          <Text
            testID="vault-transfer-available"
            className="font-mono text-label text-muted-foreground"
          >
            {availableValue}
          </Text>
        </View>
        <View className="px-0.5">
          {isDeposit && (
            <Row size="sm" label={t`Est. APR`} value={text.apr} testID="vault-transfer-apr" />
          )}
          <Row
            size="sm"
            label={t`Lockup`}
            value={<Plural value={lockupDays} one="# day" other="# days" />}
            testID="vault-transfer-lockup"
          />
          <Row
            size="sm"
            label={t`Leader commission`}
            value={text.leaderCommission}
            testID="vault-transfer-commission"
          />
        </View>
        {unlockAt !== undefined && (
          <FieldError testID="vault-transfer-lockup-warning">
            <Trans>
              Withdrawals are disabled for a lockup period after each deposit. You can withdraw
              after {unlockAt}.
            </Trans>
          </FieldError>
        )}
        <SubmitFeedbackNotice state={feedback.state} testID="vault-transfer-feedback" />
        <Button
          testID="vault-transfer-submit"
          size="large"
          full
          variant={isDeposit ? "primary" : "secondary"}
          disabled={!canSubmit}
          onPress={submit}
        >
          {title}
        </Button>
        {isDeposit && (
          <Callout testID="vault-transfer-risk" tone="short">
            <Trans>
              The {detail.name} vault uses active trading strategies that carry risk. Returns are
              not guaranteed, and you may lose some or all of your deposit. There is no compensation
              in case of loss. By continuing, you confirm that you understand and accept these
              risks.
            </Trans>
          </Callout>
        )}
      </View>
    </View>
  );
}
