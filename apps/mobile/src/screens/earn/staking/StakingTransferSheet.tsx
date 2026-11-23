// Explore › Staking · Spot ⇄ Staking 余额划转 sheet（SIGLA-1054）——`cDeposit` / `cWithdraw`，功能同 web
// `TransferHypeDialog`，版式按设计稿 explore-staking.jsx `SkTransferSheet`。
//
// 方向决定可用额来源：Spot → Staking 取 spot HYPE 可动用额（壳经 `@sigla/spot` `useHyperEvmGasBalance` 组合，
// ADR-0107 D4）；Staking → Spot 取 `undelegated`（已委托的不能直接提，要先解委托）。Staking → Spot 落地即进
// 7 天队列，文案照官方明写。上限量化 / 校验全走 `@sigla/staking` 包根。每次打开都是新挂载，方向天然回到
// 默认 Spot → Staking（web 常驻弹窗要手动复位，这里不需要）。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { withThousands, type Address } from "@sigla/shared-kernel";
import { useHyperEvmGasBalance } from "@sigla/spot";
import { useStakingOverview, useStakingTransfer, type StakingOverview } from "@sigla/staking";
import {
  stakingAmountInputOf,
  stakingBalanceRowsOf,
  stakingBalancesView,
} from "@sigla/staking/shell";

import { SubmitFeedbackNotice } from "../../../platform/feedback/SubmitFeedbackNotice";
import { useSheetSubmitFeedback } from "../../../platform/feedback/useSheetSubmitFeedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Button, Icon, RAD, Row, SheetHeader } from "../../../ui";
import { useStakingBalanceRowLabels } from "./stakingCopy";
import { StakingAmountInput, StakingSheetPlaceholder } from "./StakingSheetParts";
import {
  useRefreshStakingAccount,
  useStakingSheetSession,
  useStakingWriteErrorMessage,
} from "./stakingSheetSession";

/** spot HYPE 未到时可用额行的占位（同页头卡）。 */
const UNKNOWN = "--";

export function StakingTransferSheet({
  address,
  onClose,
}: {
  readonly address: Address;
  /** 提交成功后请持有者收起 sheet。 */
  readonly onClose: () => void;
}) {
  const { t } = useLingui();
  const session = useStakingSheetSession(address);
  const overview = useStakingOverview(address, useScreenDemand());
  const title = t`Transfer HYPE`;

  if (session.stale) return null;
  if (!session.walletReady || overview.data === undefined) {
    return (
      <StakingSheetPlaceholder
        title={title}
        testID="staking-transfer-sheet"
        walletReady={session.walletReady}
        onRetry={
          session.walletReady && overview.isError ? () => void overview.refetch() : undefined
        }
      />
    );
  }
  return (
    <StakingTransferForm
      address={address}
      overview={overview.data}
      title={title}
      onClose={onClose}
    />
  );
}

function StakingTransferForm({
  address,
  overview,
  title,
  onClose,
}: {
  readonly address: Address;
  readonly overview: StakingOverview;
  readonly title: string;
  readonly onClose: () => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const rowLabels = useStakingBalanceRowLabels();
  const spotHype = useHyperEvmGasBalance(address, useScreenDemand());
  const transfer = useStakingTransfer();
  const refresh = useRefreshStakingAccount(address);
  const errorMessage = useStakingWriteErrorMessage();
  const { feedback, submitAndClose } = useSheetSubmitFeedback(onClose);
  const [toStaking, setToStaking] = useState(true);
  const [amount, setAmount] = useState("");

  const { balances } = stakingBalancesView({
    spotAvailableHype: spotHype?.toFixed(),
    summary: overview.summary,
  });
  const spotKnown = spotHype !== null;
  const { maximum, issue } = stakingAmountInputOf(
    amount,
    toStaking ? balances.availableToTransferHype : balances.availableToStakeHype,
  );
  const pending = feedback.isPending;
  // 结果未确认（超时 / 断线）后锁定本次打开的 sheet，关掉重开才能再提交（SIGLA-1398 包 A）。
  const canSubmit = issue === null && !pending && !feedback.isLocked;
  const rows = stakingBalanceRowsOf(balances, { hide: ["totalStaked"] }).map((row) =>
    row.key === "availableToTransfer" && !spotKnown ? { ...row, value: UNKNOWN } : row,
  );

  const edit = (next: string) => {
    if (next === amount) return;
    setAmount(next);
    feedback.reset();
  };

  const submit = () => {
    if (!canSubmit) return;
    void submitAndClose({
      run: async () => {
        await transfer.mutateAsync({ hype: amount, toStaking });
        await refresh();
      },
      resolve: () => ({
        tone: "success",
        message: toStaking
          ? t`Transferred to Staking Balance`
          : t`Transfer to Spot Balance initiated`,
      }),
      resolveError: errorMessage,
      pendingMessage: t`Submitting…`,
    });
  };

  const from = toStaking ? t`Spot Balance` : t`Staking Balance`;
  const to = toStaking ? t`Staking Balance` : t`Spot Balance`;

  return (
    <View testID="staking-transfer-sheet">
      <SheetHeader title={title} titleTestID="staking-transfer-title" />
      <View className="gap-3 px-5 pb-2">
        <Text className="font-normal text-body leading-relaxed text-muted-foreground">
          {t`Transfer HYPE between your staking and spot balances.`}{" "}
          {t`Transfers from Staking Balance to Spot Balance are locked for 7 days.`}
        </Text>
        <Pressable
          testID="staking-transfer-direction"
          accessibilityRole="button"
          accessibilityLabel={
            toStaking ? t`Spot Balance to Staking Balance` : t`Staking Balance to Spot Balance`
          }
          accessibilityHint={t`Switch transfer direction`}
          accessibilityState={{ disabled: pending }}
          disabled={pending}
          onPress={() => {
            // 换方向即换可用额来源：金额清空，免得带着上一侧的量去校验另一侧（同 web / 稿）。
            setToStaking((current) => !current);
            setAmount("");
            feedback.reset();
          }}
          className="flex-row items-center bg-fill-2 px-2.5"
          style={{ height: 48, borderRadius: RAD.xl }}
        >
          <Text
            testID="staking-transfer-from"
            className="flex-1 text-center text-body font-semibold text-foreground"
          >
            {from}
          </Text>
          <View className="h-8 w-8 items-center justify-center rounded-sm bg-fill">
            <Icon name="swap-horizontal" size={16} color={colors.primary} />
          </View>
          <Text
            testID="staking-transfer-to"
            className="flex-1 text-center text-body font-semibold text-foreground"
          >
            {to}
          </Text>
        </Pressable>
        <StakingAmountInput
          testID="staking-transfer"
          value={amount}
          onChange={edit}
          maximum={maximum}
          issue={issue}
          availableLabel={t`Available`}
          availableValue={
            toStaking && !spotKnown ? UNKNOWN : `${withThousands(maximum.toFixed())} HYPE`
          }
          disabled={pending}
        />
        <View className="px-[2px]">
          {rows.map((row) => (
            <Row
              key={row.key}
              size="sm"
              label={rowLabels[row.key]}
              value={row.value}
              testID={`staking-transfer-${row.key}`}
            />
          ))}
        </View>
        <SubmitFeedbackNotice state={feedback.state} testID="staking-transfer-feedback" />
        <Button
          testID="staking-transfer-submit"
          size="large"
          full
          disabled={!canSubmit}
          onPress={submit}
        >
          {t`Transfer`}
        </Button>
      </View>
    </View>
  );
}
