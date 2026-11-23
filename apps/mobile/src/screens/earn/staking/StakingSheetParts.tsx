// Explore › Staking 写动作 sheet 的共用视觉件（SIGLA-1054）：准备中 / 读失败占位、HYPE 金额框（MAX + 校验原因行）。
// 会话 / 回读 / 错误摘要等 hook 见 `stakingSheetSession.ts`。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type { StakingAmountIssue } from "@sigla/staking";
import { HYPE_WEI_DECIMALS } from "@sigla/staking/shell";

import { Button, Field, LoadingPanel, SheetHeader, StatePanel } from "../../../ui";
import { admitDecimalAmountInput } from "../decimalAmountInput";
import { useStakingAmountIssueLabels } from "./stakingCopy";

/** 表单就绪前的占位：钱包准备中 / 读中转圈；账户读失败给 Retry（读不到就没有可用额，不出表单）。 */
export function StakingSheetPlaceholder({
  title,
  testID,
  walletReady,
  onRetry,
}: {
  readonly title: string;
  readonly testID: string;
  readonly walletReady: boolean;
  /** 传入即为读失败态。 */
  readonly onRetry?: () => void;
}) {
  const { t } = useLingui();
  return (
    <View testID={testID}>
      <SheetHeader title={title} />
      {onRetry === undefined ? (
        <LoadingPanel
          testID={`${testID}-loading`}
          label={walletReady ? undefined : t`Preparing wallet…`}
        />
      ) : (
        <StatePanel
          testID={`${testID}-error`}
          message={t`Staking account data is unavailable.`}
          onRetry={onRetry}
        />
      )}
    </View>
  );
}

/**
 * HYPE 金额框（稿 `SkAmount`）：单位 + MAX 在框内；框下一行左原因 / 可用额标签、右可用额。
 * 键入期闸走 Explore 共用的 `admitDecimalAmountInput`（超 8 位小数整次否决——HYPE `wei` 精度，
 * `HYPE_WEI_DECIMALS`）；提交前的业务校验归 `/shell` 的 `stakingAmountInputOf`（调用方算好 `issue` 传入）。
 * MAX 填回包根向下量化的上限，同 web。
 */
export function StakingAmountInput({
  testID,
  value,
  onChange,
  maximum,
  issue,
  availableLabel,
  availableValue,
  disabled,
}: {
  readonly testID: string;
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly maximum: BigNumber;
  readonly issue: StakingAmountIssue | null;
  readonly availableLabel: string;
  readonly availableValue: string;
  readonly disabled: boolean;
}) {
  const { t } = useLingui();
  const issueLabels = useStakingAmountIssueLabels();
  const decimals = HYPE_WEI_DECIMALS;
  // 空框不报 empty：那是初始态，不是错误。
  const shownIssue = value === "" ? null : issue;
  return (
    <>
      <Field
        testID={`${testID}-amount`}
        label={t`Amount`}
        value={value}
        onChangeText={(raw) => onChange(admitDecimalAmountInput(raw, value, decimals))}
        editable={!disabled}
        inputMode="decimal"
        keyboardType="decimal-pad"
        right={
          <View className="flex-row items-center gap-2">
            <Text className="text-body font-bold text-foreground">HYPE</Text>
            <Button
              testID={`${testID}-max`}
              variant="link"
              size="regular"
              disabled={disabled}
              onPress={() => onChange(maximum.toFixed())}
            >
              {t`MAX`}
            </Button>
          </View>
        }
      />
      <View className="-mt-1 flex-row justify-between gap-3 px-0.5">
        <Text
          testID={`${testID}-issue`}
          className={`font-normal shrink text-label ${shownIssue === null ? "text-muted-foreground" : "text-short"}`}
        >
          {shownIssue === null ? availableLabel : issueLabels[shownIssue]}
        </Text>
        <Text testID={`${testID}-available`} className="font-mono text-label text-muted-foreground">
          {availableValue}
        </Text>
      </View>
    </>
  );
}
