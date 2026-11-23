// 杠杆数值输入（稿 `screen-trade.jsx:885-909`）—— ± 步进 + 可编辑数字框，换掉旧的纯展示大数字。
// 稿的 web `<input>` 逐键提交；本件改走本仓既有惯例：键入期只做数字清洗，范围夹紧留到失焦
// （同 `TicketPriceField` 的 blur-commit 形态），避免半路打字被强行拉回已提交值。
//
// 杠杆是配置整数（非金融金额），普通 number 运算即可（金融算术硬规则不覆盖配置量）。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { concentric, Input, RAD } from "../../../ui";

const onlyDigits = (value: string) => value.replace(/[^0-9]/g, "");

// 外壳 fixed `RAD.card`、内距 3 ⇒ 内按钮同心圆角（concentric，ADR-0203 决策 5）
const SHELL_INSET = 3;
const STEP_BUTTON_RADIUS = { borderRadius: concentric(RAD.card, SHELL_INSET) };

function StepButton({
  glyph,
  disabled,
  accessibilityLabel,
  onPress,
}: {
  glyph: string;
  disabled: boolean;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      className={`h-full w-[52px] items-center justify-center ${disabled ? "opacity-35" : ""}`}
      style={STEP_BUTTON_RADIUS}
    >
      <Text className="text-display-sm font-medium text-muted-foreground">{glyph}</Text>
    </Pressable>
  );
}

export function LeverageStepper({
  leverage,
  maxLeverage,
  onChange,
}: {
  leverage: number;
  maxLeverage: number;
  onChange: (lev: number) => void;
}) {
  const { t } = useLingui();
  const [draft, setDraft] = useState<string | null>(null);

  const clamp = (n: number) => Math.max(1, Math.min(maxLeverage, n));

  // ± 键与数字框失焦提交竞态：点 ± 时框可能还揣着一段没提交的 draft（onBlur 还没跑，或跑的顺序
  // 在 onPress 之后）。以 draft 为准而不是 `leverage` prop——draft 是本组件自己的同步 state，
  // 不受「onBlur 提交触发的父层重渲染几时落地」影响；踩过步进后顺手清掉 draft，稍后真落地的
  // onBlur 见 draft 已空就什么都不做，两边永远只有一次写生效，不会互相盖过。
  const step = (delta: number) => {
    const base = draft === null ? leverage : Number.parseInt(draft, 10) || leverage;
    onChange(clamp(base + delta));
    setDraft(null);
  };

  const commit = () => {
    const parsed = draft === null ? Number.NaN : Number.parseInt(draft, 10);
    if (Number.isFinite(parsed)) onChange(clamp(parsed));
    setDraft(null);
  };

  return (
    // 手搓外框——不是 `Field` 覆盖的「浮动 label + 单个值 + 单位」盒式输入（那一层
    // 明令別再手搓，唯一登记例外是 `TradeSettingsSheetView` 的 Max slippage 行）。这里是另一类分子：
    // 无 label、值居中、两侧各挂一颗可独立点按的 ± 图标键，`Field` 的四档度量（单侧 unit/left 槽、
    // 左对齐值）撑不出这个形状，勉强塞进去等于用错原语。稿 `screen-trade.jsx:885-909` 的这颗控件本就
    // 是步进器而非表单框，故按新分子处理，不算「再加一处手搓外框」踩既有规则。
    <View
      className="bg-fill-2 flex-row items-center p-[3px]"
      style={{ height: 56, borderRadius: RAD.card }}
    >
      <StepButton
        glyph="−"
        disabled={leverage <= 1}
        accessibilityLabel={t`Decrease leverage`}
        onPress={() => step(-1)}
      />
      <View className="flex-1 flex-row items-baseline justify-center gap-1">
        <Input
          accessibilityLabel={t`Leverage`}
          testID="leverage-stepper-input"
          value={draft ?? String(leverage)}
          onFocus={() => setDraft(String(leverage))}
          onChangeText={(text) => setDraft(onlyDigits(text))}
          onBlur={commit}
          inputMode="numeric"
          // 聚焦即整段选中（同 SIGLA-805 数量态聚焦手感）：不选中时光标落在框首，第一下按键
          // 会插在旧值前面而不是替换掉它——想重打就直接打，不必先手动清空。
          selectTextOnFocus
          className="min-w-[54px] p-0 text-right text-display-sm font-extrabold tabular-nums text-foreground"
        />
        <Text className="text-body font-semibold text-muted-foreground">x</Text>
      </View>
      <StepButton
        glyph="+"
        disabled={leverage >= maxLeverage}
        accessibilityLabel={t`Increase leverage`}
        onPress={() => step(1)}
      />
    </View>
  );
}
