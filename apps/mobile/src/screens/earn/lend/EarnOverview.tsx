// Explore › Earn 页头（SIGLA-1047）—— 对照设计稿 explore-earn.jsx 的汇总卡 + 四动作栏。
// 汇总三值来自 `calculateLendingSummary`（访客 / 账户未到 ⇒ unknown ⇒ `--`）；四动作的可用性逐条由
// `@sigla/lending` 的 Earn Action Eligibility 裁定，本层只渲染「可用 / 置灰 / 置灰且可点开原因」三态。
// 触屏没有 hover tooltip：有说明的禁用按钮仍可点，点开说明 sheet 讲原因（web 的禁用 tooltip 等价物）。说明 sheet 由
// 按钮 / 汇总卡自持（ADR-0233）：按钮在 Asset 详情 sheet 里时叠放其上，关掉回到详情页。
import { Pressable, Text, View } from "react-native";
import type { MessageDescriptor } from "@lingui/core";
import { useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import { formatEarnHealthFactor } from "@sigla/lending/shell";
import { useHideBalances } from "@sigla/trade-settings";

import { maskBalance } from "../../../platform/format/maskPnl";
import { formatOfficialUsd } from "../../../platform/format/usd";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Button, Card, Icon, Stat, useSheetWith } from "../../../ui";
import { ExploreInfoSheet, type ExploreInfo } from "../ExploreInfoSheet";

interface EarnActionButtonProps {
  readonly label: string;
  readonly testID: string;
  readonly enabled: boolean;
  /** 禁用且有面向用户的说明（`earnActionDisabledReason`）时给；可用时忽略。 */
  readonly reason: MessageDescriptor | undefined;
  readonly onPress: () => void;
  readonly primary?: boolean;
}

/** Earn 动作入口（页头四个 + 卡片行内两个共用）。 */
export function EarnActionButton({
  label,
  testID,
  enabled,
  reason,
  onPress,
  primary = false,
}: EarnActionButtonProps) {
  const { i18n } = useLingui();
  const variant = primary ? "primary" : "secondary";
  if (enabled) {
    return (
      <Button
        testID={testID}
        accessibilityLabel={label}
        variant={variant}
        size="regular"
        full
        onPress={onPress}
      >
        {label}
      </Button>
    );
  }
  if (reason === undefined) {
    return (
      <Button
        testID={testID}
        accessibilityLabel={label}
        variant={variant}
        size="regular"
        full
        disabled
      >
        {label}
      </Button>
    );
  }
  return (
    <DisabledReasonButton
      label={label}
      testID={testID}
      description={i18n._(reason)}
      variant={variant}
    />
  );
}

/** 置灰但可点开原因的按钮：自持说明 sheet。 */
function DisabledReasonButton({
  label,
  testID,
  description,
  variant,
}: {
  readonly label: string;
  readonly testID: string;
  readonly description: string;
  readonly variant: "primary" | "secondary";
}) {
  const infoSheet = useSheetWith<ExploreInfo>();
  return (
    <>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={description}
        accessibilityState={{ disabled: true }}
        onPress={() => void infoSheet.present({ title: label, description })}
      >
        {/* 视觉沿用 Button 的禁用态；触摸归外层（内层 Pressable 已 disabled，不接事件）。 */}
        <View pointerEvents="none">
          <Button variant={variant} size="regular" full disabled>
            {label}
          </Button>
        </View>
      </Pressable>
      <ExploreInfoSheet sheet={infoSheet} testID={`${testID}-info-sheet`} />
    </>
  );
}

export interface EarnHeaderActionState {
  readonly enabled: boolean;
  readonly reason: MessageDescriptor | undefined;
  readonly onPress: () => void;
}

export function EarnHeaderActionBar({
  supply,
  withdraw,
  borrow,
  repay,
}: {
  readonly supply: EarnHeaderActionState;
  readonly withdraw: EarnHeaderActionState;
  readonly borrow: EarnHeaderActionState;
  readonly repay: EarnHeaderActionState;
}) {
  const { t } = useLingui();
  const actions = [
    { key: "supply", label: t`Supply`, state: supply, primary: true },
    { key: "withdraw", label: t`Withdraw`, state: withdraw, primary: false },
    { key: "borrow", label: t`Borrow`, state: borrow, primary: false },
    { key: "repay", label: t`Repay`, state: repay, primary: false },
  ] as const;
  return (
    <View className="mb-[18px] flex-row gap-2">
      {actions.map((action) => (
        <View key={action.key} className="min-w-0 flex-1">
          <EarnActionButton
            label={action.label}
            testID={`earn-global-${action.key}`}
            enabled={action.state.enabled}
            reason={action.state.reason}
            onPress={action.state.onPress}
            primary={action.primary}
          />
        </View>
      ))}
    </View>
  );
}

export function EarnSummaryCard({
  healthFactorPercent,
  totalSuppliedUsdc,
  totalBorrowedUsdc,
  portfolioMargin,
}: {
  readonly healthFactorPercent: BigNumber | undefined;
  readonly totalSuppliedUsdc: BigNumber | undefined;
  readonly totalBorrowedUsdc: BigNumber | undefined;
  readonly portfolioMargin: boolean;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const hideBalances = useHideBalances();
  // 说明文案逐字同 web 页头（按账户模式二选一）与 web Health Factor tooltip。
  const about = portfolioMargin
    ? t`Supplying and borrowing happen automatically on Portfolio Margin mode. Quote assets like USDC or USDT that are not being utilized are supplied and earn interest. Trades that require additional quote assets will borrow against collateral like HYPE or BTC. Borrows pay interest, and collateral remains locked until the borrows are repaid.`
    : t`Supply quote assets like USDC or USDT to earn interest or supply assets like HYPE or BTC as collateral to borrow against. Quote asset suppliers earn yield paid by borrowers. Borrowers pay interest, and collateral remains locked until the borrows are repaid.`;
  const healthFactorLabel = t`Your Health Factor`;
  const healthFactorHint = t`Account Value weighted by LTV / Borrowed Amount. If this number is below 100%, the account cannot borrow more.`;
  const infoSheet = useSheetWith<ExploreInfo>();
  const openInfo = (title: string, description: string) =>
    void infoSheet.present({ title, description });

  return (
    <Card className="mb-3">
      <View className="flex-row items-center gap-1">
        <Text className="text-label font-medium text-muted-foreground">{t`Your Total Supplied`}</Text>
        <Pressable
          testID="earn-about"
          accessibilityRole="button"
          accessibilityLabel={t`About Earn`}
          hitSlop={8}
          onPress={() => openInfo(t`About Earn`, about)}
        >
          <Icon name="information-circle-outline" size={13} color={colors.mutedForeground} />
        </Pressable>
      </View>
      <Text
        testID="earn-summary-total-supplied"
        className="mt-0.5 font-mono-bold text-display tracking-tight text-foreground"
      >
        {maskBalance(
          formatOfficialUsd(totalSuppliedUsdc),
          hideBalances && totalSuppliedUsdc !== undefined,
        )}
      </Text>
      <View className="mt-3 flex-row gap-4">
        <Stat
          size="lg"
          mono
          className="flex-1"
          label={t`Your Total Borrowed`}
          value={maskBalance(
            formatOfficialUsd(totalBorrowedUsdc),
            hideBalances && totalBorrowedUsdc !== undefined,
          )}
          testID="earn-summary-total-borrowed"
        />
        <Pressable
          className="flex-1"
          accessibilityRole="button"
          accessibilityLabel={healthFactorLabel}
          accessibilityHint={healthFactorHint}
          onPress={() => openInfo(healthFactorLabel, healthFactorHint)}
        >
          <Stat
            size="lg"
            mono
            label={<Text className="underline">{healthFactorLabel}</Text>}
            value={formatEarnHealthFactor(healthFactorPercent)}
            testID="earn-summary-health-factor"
          />
        </Pressable>
      </View>
      <ExploreInfoSheet sheet={infoSheet} testID="earn-info-sheet" />
    </Card>
  );
}
