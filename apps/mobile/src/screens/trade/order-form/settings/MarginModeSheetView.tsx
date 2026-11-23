// 保证金模式 sheet body（mobile-margin-mode issue 02）—— 镜像 web MarginModeDialog 语义：
// Cross/Isolated 两卡 + 官方风险文案 + 选中 check + 切换约束 gate（有持仓/onlyIsolated 禁切）。
// presentational：pending 选择 / gate / 写提交由父（OrderForm）算并注入；本体不读 account、不调写 hook。
// 真签名写 → 显式 Confirm（非 mockup 的即点即关），与 web 一致。标题由父 <Sheet title> 渲，本体只渲 body。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { MarginMode, MarginModeSwitchAssessment, MarginModeSwitchBlock } from "@sigla/perps";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Button, Callout, Icon } from "../../../../ui";

const MODES: readonly MarginMode[] = ["cross", "isolated"];

export function MarginModeSheetView({
  selected,
  gate,
  disabled,
  isPending,
  onSelect,
  onConfirm,
}: {
  selected: MarginMode;
  gate: MarginModeSwitchAssessment;
  /** 结构性 gate 之外还叠了成品写动作的 `disabled`（值没变 / in-flight / 未确认的写），父注入。 */
  disabled: boolean;
  isPending: boolean;
  onSelect: (mode: MarginMode) => void;
  onConfirm: () => void;
}) {
  const colors = useThemeColors();
  const { t } = useLingui();
  const labels: Record<MarginMode, string> = { cross: t`Cross`, isolated: t`Isolated` };
  const descriptions: Record<MarginMode, string> = {
    cross: t`All cross-margin positions share the same cross-margin collateral. If liquidation occurs, your cross-margin balance and other open cross-margin positions may also be liquidated.`,
    isolated: t`Isolated margin limits collateral to one position. The position is liquidated when it no longer meets its maintenance-margin requirement. You can add or remove margin for that position manually.`,
  };
  const blockHints: Record<MarginModeSwitchBlock, string> = {
    onlyIsolated: t`This market only supports isolated margin.`,
    hasPosition: t`Close this position before changing margin mode.`,
  };
  return (
    <View className="gap-1 pt-1">
      {gate.reason && (
        <Callout tone="short" icon className="mb-1">
          {blockHints[gate.reason]}
        </Callout>
      )}

      {MODES.map((mode) => {
        const on = selected === mode;
        return (
          <Pressable
            key={mode}
            accessibilityLabel={labels[mode]}
            accessibilityRole="radio"
            accessibilityState={{ disabled: gate.disabled, selected: on }}
            disabled={gate.disabled}
            onPress={() => onSelect(mode)}
            className={`flex-row items-start justify-between gap-3 border-b border-hair py-3.5 ${gate.disabled ? "opacity-60" : ""}`}
          >
            <View className="flex-1">
              <Text className={`text-title font-bold ${on ? "text-primary" : "text-foreground"}`}>
                {labels[mode]}
              </Text>
              <Text className="font-normal mt-1 text-label leading-relaxed text-text-3">
                {descriptions[mode]}
              </Text>
            </View>
            {on && <Icon name="checkmark" size={18} color={colors.primary} />}
          </Pressable>
        );
      })}

      <View className="pt-3">
        <Button variant="primary" size="large" full disabled={disabled} onPress={onConfirm}>
          {isPending ? t`Submitting…` : t`Confirm`}
        </Button>
      </View>
    </View>
  );
}
