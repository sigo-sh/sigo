// Explore › Staking 页头写入口三键（SIGLA-1054，稿 `Spot ⇄ Staking` / `Unstake` / `Stake`）；开哪个 sheet 归
// `useStakingWriteEntry`。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Button, Icon } from "../../../ui";
import type { StakingWriteEntry } from "./useStakingWriteEntry";

/**
 * 页头三键（稿 1.3fr / 1fr / 1fr）。Unstake：已登录且零委托时置灰（web 零委托时干脆不渲染，稿是置灰——
 * 按稿）；访客可点（只拉登录）。
 */
export function StakingActionBar({
  entry,
  hasStake,
}: {
  readonly entry: StakingWriteEntry;
  readonly hasStake: boolean;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  return (
    <View className="mb-[18px] flex-row gap-2">
      <View className="flex-[1.3]">
        <Button
          testID="staking-open-transfer"
          size="regular"
          variant="secondary"
          full
          disabled={!entry.ready}
          accessibilityLabel={t`Spot / Staking Balance Transfer`}
          onPress={() => entry.open({ kind: "transfer" })}
        >
          {t`Spot`} <Icon name="swap-horizontal" size={14} color={colors.foreground} /> {t`Staking`}
        </Button>
      </View>
      <View className="flex-1">
        <Button
          testID="staking-open-unstake"
          size="regular"
          variant="secondary"
          full
          disabled={entry.unstakeBlocked(hasStake)}
          onPress={() => entry.open({ kind: "unstake", validator: null })}
        >
          {t`Unstake`}
        </Button>
      </View>
      <View className="flex-1">
        <Button
          testID="staking-open-stake"
          size="regular"
          full
          disabled={!entry.ready}
          onPress={() => entry.open({ kind: "stake", validator: null })}
        >
          {t`Stake`}
        </Button>
      </View>
    </View>
  );
}
