// Explore › Staking 页头卡（稿 explore-staking.jsx 顶部卡）—— 功能同 web `StakingSummaryCards`：
// Your Stake / 全网 Total Staked（两个都是 floor 整数，ADR-0107 D3）+ Staking Balance 四行
// （`stakingBalanceRowsOf`，行序与 8 位小数口径归 `@sigla/staking/shell`，key → 文案留壳）。
// 触屏没有 hover tooltip：About（稿右上 ⓘ）点开卡片自持的说明 sheet（ADR-0233）；Pending 行的 7 天锁定说明就地展开（稿 `SkPendingRow`，SIGLA-1423）。
// 个人项在账户概览未到（访客 / 首读中 / 读失败）时一律 `--`；读失败另挂 Retry 条。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { StakingBalances } from "@sigla/staking";
import { stakingBalanceRowsOf } from "@sigla/staking/shell";
import { useHideBalances } from "@sigla/trade-settings";

import { maskBalance } from "../../../platform/format/maskPnl";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Card, DegradedNotice, Divider, Icon, Row, Stat, useSheetWith } from "../../../ui";
import { ExploreInfoSheet, type ExploreInfo } from "../ExploreInfoSheet";
import { useStakingBalanceRowLabels } from "./stakingCopy";

/** 个人项未知（访客 / 未到 / 读失败）的占位。 */
const UNKNOWN = "--";

/** Pending 行：点标签就地展开 7 天锁定说明（不弹 sheet）。 */
function PendingRow({
  label,
  value,
  tip,
}: {
  readonly label: string;
  readonly value: string;
  readonly tip: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Row
        size="xs"
        label={label}
        value={value}
        testID="staking-balance-pendingWithdrawals"
        infoHint={tip}
        onLabelPress={() => setOpen((current) => !current)}
      />
      {open && (
        <Text
          testID="staking-pending-tip"
          className="font-normal pb-1 text-label leading-[18px] text-text-3"
        >
          {tip}
        </Text>
      )}
    </>
  );
}

export function StakingOverviewCard({
  balances,
  spotAvailableKnown,
  networkStakeText,
  yourStakeText,
  accountError,
  onRetryAccount,
}: {
  /** 账户概览已到才有；undefined ⇒ 个人项 `--`。 */
  readonly balances: StakingBalances | undefined;
  /** spot 侧 HYPE 可动用额已到；未到时 Available to Transfer 显 `--` 而不是包根的 0 兜底。 */
  readonly spotAvailableKnown: boolean;
  /** 全网 Total Staked 整数展示；验证人列表未到 ⇒ undefined ⇒ `--`。 */
  readonly networkStakeText: string | undefined;
  /** Your Stake 整数展示；账户概览未到 ⇒ undefined ⇒ `--`。 */
  readonly yourStakeText: string | undefined;
  readonly accountError: boolean;
  readonly onRetryAccount: () => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const hideBalances = useHideBalances();
  const rowLabels = useStakingBalanceRowLabels();
  const pendingTip = t`Transfers out of Staking Balance are locked for 7 days.`;
  const infoSheet = useSheetWith<ExploreInfo>();
  // 行序恒取包根投影；未知时只把值换成占位（占位不遮，同 maskBalance 约束②）。
  const rows = stakingBalanceRowsOf(balances).map((row) =>
    balances === undefined || (row.key === "availableToTransfer" && !spotAvailableKnown)
      ? { ...row, value: UNKNOWN }
      : { ...row, value: maskBalance(row.value, hideBalances) },
  );

  return (
    <Card pad="lg" className="mb-3">
      <View className="flex-row items-center gap-1">
        <Text className="text-label font-medium text-muted-foreground">{t`Your Stake`}</Text>
        <Pressable
          testID="staking-about"
          accessibilityRole="button"
          accessibilityLabel={t`About Staking`}
          hitSlop={8}
          onPress={() =>
            void infoSheet.present({
              title: t`About Staking`,
              description: t`The Hyperliquid L1 is a proof-of-stake blockchain where stakers delegate the native token HYPE to validators to earn staking rewards. Stakers only receive rewards when the validator successfully participates in consensus, so stakers should only delegate to reputable and trusted validators.`,
            })
          }
        >
          <Icon name="information-circle-outline" size={13} color={colors.mutedForeground} />
        </Pressable>
      </View>
      <Text
        testID="staking-your-stake"
        className="mt-0.5 font-mono-bold text-display tracking-[-0.02em] text-foreground"
      >
        {yourStakeText === undefined ? UNKNOWN : maskBalance(yourStakeText, hideBalances)}{" "}
        <Text className="text-title text-muted-foreground">HYPE</Text>
      </Text>
      <Stat
        size="lg"
        mono
        className="mt-2.5"
        label={t`Total Staked`}
        value={networkStakeText === undefined ? UNKNOWN : `${networkStakeText} HYPE`}
        testID="staking-network-total"
      />
      <Divider className="mb-2 mt-3.5" />
      <Text className="mb-0.5 text-body font-bold text-foreground">{t`Staking Balance`}</Text>
      {rows.map((row) =>
        row.key === "pendingWithdrawals" ? (
          <PendingRow
            key={row.key}
            label={rowLabels.pendingWithdrawals}
            value={row.value}
            tip={pendingTip}
          />
        ) : (
          <Row
            key={row.key}
            size="xs"
            label={rowLabels[row.key]}
            value={row.value}
            testID={`staking-balance-${row.key}`}
          />
        ),
      )}
      {accountError && (
        <DegradedNotice
          testID="staking-account-error"
          className="mt-2"
          message={t`Staking account data is unavailable.`}
          onRetry={onRetryAccount}
        />
      )}
      <ExploreInfoSheet sheet={infoSheet} testID="staking-info-sheet" />
    </Card>
  );
}
