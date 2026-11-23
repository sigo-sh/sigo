// Explore › Staking 三个视图的卡片行（稿 explore-staking.jsx 的验证人行 / Reward 行 / Action 行）。
// 字段集同 web 三张表：验证人 = Name / Description / Stake / Your Stake / Uptime / Est. APR / Status /
// Commission（行内放稿的那几项，其余进行尾 ⓘ 点开的详情 sheet）；Reward = Time / Source / Amount；Action = Time /
// Action / Validator / Amount Change / Transfer Countdown。格式化与取整口径全走 `@sigla/staking` 读模型的展示行
// （ADR-0107 D3：Stake 列 floor、Your Stake 列 round、金额 8 位小数），本层只排版与着色。
import { Pressable, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { formatDateTime } from "@sigla/shared-kernel";
import type {
  StakingAction,
  StakingActionDisplayRow,
  StakingRewardDisplayRow,
  StakingValidatorDisplayRow,
  ValidatorStatus,
} from "@sigla/staking";
import { stakingTransferCountdown } from "@sigla/staking/shell";

import { useSecondClock } from "../../../platform/clock/useSecondClock";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { Tag, toneClass, type SignedTone, type TagTone } from "../../../ui";
import {
  useRewardSourceLabels,
  useStakingActionLabel,
  useValidatorStatusLabels,
} from "./stakingCopy";

const STATUS_TONE: Record<ValidatorStatus, TagTone> = {
  active: "up",
  inactive: "neutral",
  offline: "down",
};

/** 验证人行。点行 = 开详情 sheet（卡片行放不下的 web 列在那里补齐，Stake 预选由详情底部按钮带，SIGLA-1423）。 */
export function ValidatorRowView({
  row,
  first,
  onPress,
}: {
  readonly row: StakingValidatorDisplayRow;
  readonly first: boolean;
  readonly onPress: () => void;
}) {
  const { t } = useLingui();
  const statusLabels = useValidatorStatusLabels();
  const { validator } = row;
  const { status } = row;
  const commission = row.text.commission;
  return (
    <Pressable
      testID={`staking-validator-${validator.address}`}
      accessibilityRole="button"
      accessibilityLabel={validator.name}
      accessibilityHint={t`View validator details`}
      onPress={onPress}
      className={`flex-row items-center gap-2.5 px-1 py-[11px] ${first ? "" : "border-t border-hair"}`}
    >
      <View className="min-w-0 flex-1">
        <View className="flex-row items-center gap-1.5">
          <Text numberOfLines={1} className="shrink text-body font-bold text-foreground">
            {validator.name}
          </Text>
          {/* 稿只在非常态时挂状态签（Active 是默认态，不占行宽）；完整状态在详情 sheet。 */}
          {status !== "active" && <Tag tone={STATUS_TONE[status]}>{statusLabels[status]}</Tag>}
          {row.yourStakeHype !== null && <Tag tone="accent">{t`Staked`}</Tag>}
        </View>
        <Text numberOfLines={1} className="font-normal mt-0.5 text-label text-muted-foreground">
          {validator.description}
        </Text>
      </View>
      <Text
        testID={`staking-validator-apr-${validator.address}`}
        className={`w-[70px] text-right font-mono-bold text-body ${toneClass(row.aprPct === null ? "neutral" : "long")}`}
      >
        {row.text.apr}
      </Text>
      <View className="w-[96px] items-end">
        <Text
          testID={`staking-validator-stake-${validator.address}`}
          className="font-mono-semibold text-body text-foreground"
        >
          {row.text.stake}
        </Text>
        <Text className="mt-px font-mono text-caption text-muted-foreground">
          <Trans>{commission} fee</Trans>
        </Text>
      </View>
    </Pressable>
  );
}

export function StakingRewardRowView({
  row,
  id,
  first,
}: {
  readonly row: StakingRewardDisplayRow;
  readonly id: string;
  readonly first: boolean;
}) {
  const { i18n } = useLingui();
  const sourceLabels = useRewardSourceLabels();
  return (
    <View
      testID={`staking-reward-row-${id}`}
      className={`flex-row items-center gap-3 px-1 py-[11px] ${first ? "" : "border-t border-hair"}`}
    >
      <View className="min-w-0 flex-1">
        <Text className="text-body font-bold text-foreground">{sourceLabels[row.source]}</Text>
        <Text className="mt-0.5 font-mono text-label text-muted-foreground">
          {formatDateTime(row.timeMs, i18n.locale)}
        </Text>
      </View>
      <Text
        testID={`staking-reward-amount-${id}`}
        className={`font-mono-bold text-body ${toneClass("long")}`}
      >
        +{row.amountText} <Text className="font-mono-semibold text-muted-foreground">HYPE</Text>
      </Text>
    </View>
  );
}

/** 7 天提取队列倒计时（官方每秒刷）；已配对或已到点即 Completed。屏失焦停钟（ADR-0130）。 */
function TransferCountdown({
  completionMs,
  isSettled,
  testID,
}: {
  readonly completionMs: number;
  readonly isSettled: boolean;
  readonly testID: string;
}) {
  const now = useSecondClock(useScreenDemand().display);
  const countdown = stakingTransferCountdown({ completionMs, isSettled }, now);
  return (
    <Text testID={testID} className="font-normal mt-0.5 text-label text-muted-foreground">
      {countdown === null ? <Trans>Completed</Trans> : <Trans>Countdown · {countdown}</Trans>}
    </Text>
  );
}

/** 只有 spot ↔ staking 划转带资金方向；委托 / 解委托是余额内挪位，不着色。 */
const AMOUNT_TONE: Record<StakingAction["kind"], SignedTone | undefined> = {
  deposit: "long",
  withdrawal: "short",
  delegate: undefined,
  undelegate: undefined,
};

export function StakingActionRowView({
  row,
  first,
}: {
  /** `validatorText` = `名字: 地址`（web 表格与 CSV 同一份口径）。 */
  readonly row: StakingActionDisplayRow;
  readonly first: boolean;
}) {
  const { i18n } = useLingui();
  const actionLabel = useStakingActionLabel();
  return (
    <View
      testID={`staking-action-row-${row.id}`}
      className={`flex-row items-start gap-3 px-1 py-[11px] ${first ? "" : "border-t border-hair"}`}
    >
      <View className="min-w-0 flex-1">
        <Text className="text-body font-bold text-foreground">{actionLabel(row)}</Text>
        {row.validator !== null && (
          <Text
            testID={`staking-action-validator-${row.id}`}
            numberOfLines={1}
            ellipsizeMode="middle"
            className="font-normal mt-0.5 text-label text-muted-foreground"
          >
            {row.validatorText}
          </Text>
        )}
        <Text className="mt-0.5 font-mono text-label text-muted-foreground">
          {formatDateTime(row.timeMs, i18n.locale)}
        </Text>
      </View>
      <View className="shrink-0 items-end">
        <Text
          testID={`staking-action-amount-${row.id}`}
          className={`font-mono-bold text-body ${toneClass(AMOUNT_TONE[row.kind])}`}
        >
          {row.amountText}
        </Text>
        {row.completionMs !== null && (
          <TransferCountdown
            completionMs={row.completionMs}
            isSettled={row.isSettled}
            testID={`staking-action-countdown-${row.id}`}
          />
        )}
      </View>
    </View>
  );
}
