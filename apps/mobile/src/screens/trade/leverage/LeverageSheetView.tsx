// 杠杆 sheet（issue 04 + mobile-margin-mode，SIGLA-868 照稿 `screen-trade.jsx:885-909` 全面还原）——
// 副标题（币对 + 打开时的权威杠杆）+ ± 步进/可编辑数字 + 滑块 + 等分刻度行 + Max position size 单行 +
// 常驻强平风险提示 + 静态 Confirm。slider/输入改的是父注入的本地 pending（仅 sheet 内）；Confirm 走真写由父层 perps
// 语义 action 持有，成功后才反映到 resolved/下单预览（镜像 web + HL「按已设杠杆交易」）。
// 杠杆是配置整数（非金融金额），pct↔lev 用普通 number 运算即可（金融硬规则不覆盖配置量）。
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type { PerpMarket } from "@sigla/perps";
import { leverageFromSliderPercent, leverageSliderPercent } from "@sigla/perps/shell";

import { Button, PercentSlider } from "../../../ui";
import { LeverageStepper } from "./LeverageStepper";
import { leverageTickValues } from "./leverageTicks";
import { LeverageTierNote } from "./LeverageTierNote";

export function LeverageSheetView({
  market,
  leverage,
  currentLeverage,
  maxPositionNotional,
  disabled,
  isPending,
  onChange,
  onConfirm,
}: {
  market: PerpMarket;
  leverage: number;
  /** 挂载时的权威杠杆——副标题「current leverage」基准，不随本地 pending 变化。 */
  currentLeverage: number;
  /** 所选杠杆的有限最大仓位名义额；`null` = margin-tier 投影没有下一档有限上界（不是 0）。 */
  maxPositionNotional: BigNumber | null;
  /** 成品写动作的 `disabled`（值没变 / in-flight / 未确认的写），由父注入，本体不自己再判一次。 */
  disabled: boolean;
  isPending: boolean;
  onChange: (lev: number) => void;
  onConfirm: () => void;
}) {
  const { t } = useLingui();
  const maxLeverage = market.maxLeverage;
  const ticks = leverageTickValues(maxLeverage);

  return (
    <View className="gap-4 pt-1">
      <Text className="-mt-1 text-label font-medium text-muted-foreground">
        <Trans>
          {market.displayName} · current leverage {currentLeverage}x
        </Trans>
      </Text>

      <LeverageStepper leverage={leverage} maxLeverage={maxLeverage} onChange={onChange} />

      <View className="gap-1.5">
        <PercentSlider
          value={leverageSliderPercent(leverage, maxLeverage)}
          onChange={(pct) => onChange(leverageFromSliderPercent(pct, maxLeverage))}
        />
        <View className="flex-row justify-between px-0.5">
          {/* key 是滑块上的固定档位槽（0/25/50/75/100%），不是可重排/过滤的列表项身份——
              该槽位恒在，变的只是槽位里的刻度值（随 market.maxLeverage 换市场）。 */}
          {ticks.map((v, slot) => (
            <Text key={`slot-${slot}`} className="text-caption font-semibold text-muted-foreground">
              {`${v}x`}
            </Text>
          ))}
        </View>
      </View>

      <LeverageTierNote selectedLeverage={leverage} maxPositionNotional={maxPositionNotional} />

      <Text
        testID="leverage-risk-note"
        className="font-normal text-label leading-[18px] text-warning"
      >
        <Trans>Note that setting a higher leverage increases the risk of liquidation.</Trans>
      </Text>

      <Button
        testID="leverage-confirm-cta"
        variant="primary"
        size="large"
        full
        disabled={disabled}
        onPress={onConfirm}
      >
        {isPending ? t`Submitting…` : <Trans>Confirm</Trans>}
      </Button>
    </View>
  );
}
