// 全屏下单页（SIGLA-2168）自定义数字键盘：照钉住的稿 `mobile-outcome-trade.dc.html`，
// 3 列 × 4 行（1–9 / . / 0 / 退格），键面 60 高、无系统键盘。
// 本件零业务：只把「按了哪个键」交给调用方，编辑串的合法性与精度门在 outcome 内核 `outcomeAmountInput`。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { OutcomeAmountKey } from "@sigla/outcome/shell";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon } from "../../../ui";

const KEYS: ReadonlyArray<OutcomeAmountKey> = [
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  ".",
  "0",
  "delete",
];

/** 键面文字样式：稿是 28pt 半粗；字号走阶梯最大档 `display-sm`（ADR-0186 不开放任意值）。 */
const KEY_TEXT_CLASS = "text-display-sm font-semibold text-foreground";

export function OutcomeAmountKeyboard({
  onKey,
}: {
  readonly onKey: (key: OutcomeAmountKey) => void;
}) {
  const colors = useThemeColors();
  const { t } = useLingui();
  return (
    <View testID="outcome-order-keyboard" className="w-full px-6">
      {[0, 1, 2, 3].map((row) => (
        <View key={row} className="flex-row">
          {KEYS.slice(row * 3, row * 3 + 3).map((key) => (
            <Pressable
              key={key}
              testID={keyTestId(key)}
              accessibilityRole="button"
              accessibilityLabel={key === "delete" ? t`Delete` : key}
              onPress={() => onKey(key)}
              className="h-[60px] flex-1 items-center justify-center active:opacity-50"
            >
              {key === "delete" ? (
                <Icon name="arrow-back" size={24} color={colors.foreground} />
              ) : (
                <Text className={KEY_TEXT_CLASS}>{key}</Text>
              )}
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}

/** 测试锚点：`.` 写 `dot`（testID 里不带点号），退格写 `delete`。 */
function keyTestId(key: OutcomeAmountKey): string {
  return `outcome-order-key-${key === "." ? "dot" : key}`;
}
