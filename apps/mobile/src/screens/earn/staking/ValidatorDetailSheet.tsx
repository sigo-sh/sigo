// 验证人详情 sheet body（稿 explore-staking.jsx 的 `sv` 分支）—— 卡片行放不下的 web 列在这里补齐：
// 完整 Description / Status / Stake / Your Stake / Uptime / Est. APR（当前窗口）/ Commission / Address。
// 数据由 StakingTab 在点开时按当前窗口投影好传入。底部 Unstake / Stake 两键（稿同款，SIGLA-1054）：置灰判据
// `useStakingWriteGate` 在 body 里读而不是由触发点快照传入（sheet 开着时身份可能从未定变已定）；点了只把写请求
// 交给持有者（`onWrite`），持有者收起本 sheet、原生关闭完成后再走写入口路由（开写 sheet / 访客拉登录）。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { StakingValidatorDisplayRow, ValidatorStatus } from "@sigla/staking";
import { useHideBalances } from "@sigla/trade-settings";

import { maskBalance } from "../../../platform/format/maskPnl";
import { Button, Row, SheetHeader, type RowTone } from "../../../ui";
import { useValidatorSortLabels, useValidatorStatusLabels } from "./stakingCopy";
import { useStakingWriteGate, type StakingWriteRequest } from "./useStakingWriteEntry";

const STATUS_TONE: Record<ValidatorStatus, RowTone> = {
  active: "long",
  inactive: "neutral",
  offline: "short",
};

export function ValidatorDetailSheet({
  row,
  bucketLabel,
  showYourStake,
  onWrite,
}: {
  readonly row: StakingValidatorDisplayRow;
  readonly bucketLabel: string;
  /** 访客无此项（web 访客隐藏 Your Stake 列）。 */
  readonly showYourStake: boolean;
  readonly onWrite: (request: StakingWriteRequest) => void;
}) {
  const { t, i18n } = useLingui();
  const labels = useValidatorSortLabels();
  const statusLabels = useValidatorStatusLabels();
  const hideBalances = useHideBalances();
  const { validator } = row;
  const writeGate = useStakingWriteGate();
  const { status } = row;
  // Your Stake 是 round（官方），与 Stake 的 floor 刻意不同（ADR 0107-staking-standalone-surface-and-master-signed-writes D3，取整方向归包根）；无委托 = 官方 `-`。
  const yourStake =
    row.yourStakeHype === null
      ? row.text.yourStake
      : maskBalance(`${row.text.yourStake} HYPE`, hideBalances);
  return (
    <View testID="staking-validator-sheet">
      <SheetHeader title={validator.name} />
      <View className="gap-3.5 px-5 pb-1">
        {validator.description !== "" && (
          <Text className="font-normal text-body leading-[22px] text-muted-foreground">
            {validator.description}
          </Text>
        )}
        <View className="rounded-card bg-fill-2 px-3.5 py-1.5">
          <Row
            size="sm"
            mono={false}
            label={labels.status}
            value={statusLabels[status]}
            tone={STATUS_TONE[status]}
            testID="staking-validator-sheet-status"
          />
          <Row
            size="sm"
            label={labels.stake}
            value={`${row.text.stake} HYPE`}
            testID="staking-validator-sheet-stake"
          />
          {showYourStake && (
            <Row
              size="sm"
              label={labels.yourStake}
              value={yourStake}
              testID="staking-validator-sheet-your-stake"
            />
          )}
          <Row
            size="sm"
            label={labels.uptime}
            value={row.text.uptime}
            testID="staking-validator-sheet-uptime"
          />
          <Row
            size="sm"
            label={i18n._(msg({ message: `Est. APR (${ph({ bucketLabel })})` }))}
            value={row.text.apr}
            tone={row.aprPct === null ? "neutral" : "long"}
            testID="staking-validator-sheet-apr"
          />
          <Row
            size="sm"
            label={labels.commission}
            value={row.text.commission}
            testID="staking-validator-sheet-commission"
          />
          <Row
            size="sm"
            label={t`Address`}
            value={validator.address}
            testID="staking-validator-sheet-address"
          />
        </View>
        <View className="flex-row gap-2.5">
          <View className="flex-1">
            <Button
              testID="staking-validator-sheet-unstake-action"
              variant="secondary"
              full
              // 稿：在该验证人无委托（`yours <= 0`）置灰。
              disabled={writeGate.unstakeBlocked(row.yourStakeHype !== null)}
              onPress={() => onWrite({ kind: "unstake", validator: validator.address })}
            >
              {t`Unstake`}
            </Button>
          </View>
          <View className="flex-1">
            <Button
              testID="staking-validator-sheet-stake-action"
              full
              // 不按 status 置灰（稿是 Active 才可点）：功能以 web 为准，web 候选含 jailed 照常可委托。
              disabled={!writeGate.ready}
              onPress={() => onWrite({ kind: "stake", validator: validator.address })}
            >
              {t`Stake`}
            </Button>
          </View>
        </View>
      </View>
    </View>
  );
}
