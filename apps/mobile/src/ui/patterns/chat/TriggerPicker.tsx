// 统一触发候选面板（ADR-0365 §4 / §9，SIG-249）：@ 提及、$ 币种、/ 技能共用一套列表。
// 只画壳喂进来的选项（数据源与过滤归各 context / 壳）；空态、加载态、置灰原因都是纯展示。
import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Trans } from "@lingui/react/macro";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Icon } from "../../primitives/icon/Icon";

export interface TriggerPickerOption {
  readonly id: string;
  readonly label: string;
  /** 右侧一行弱化说明（用户名 / 币种名 / 技能描述）。 */
  readonly hint?: string;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  /** 行下方额外说明（技能需要的连接不满足等），纯文本。 */
  readonly note?: string;
}

export function TriggerPicker({
  testID,
  title,
  options,
  emptyText,
  loading = false,
  footer,
  onPick,
}: {
  readonly testID: string;
  readonly title?: string;
  readonly options: readonly TriggerPickerOption[];
  readonly emptyText?: string;
  readonly loading?: boolean;
  /** 面板底部的一行动作（技能「Open connections」等）。 */
  readonly footer?: ReactNode;
  readonly onPick: (option: TriggerPickerOption) => void;
}) {
  const colors = useThemeColors();
  return (
    <View
      testID={testID}
      accessibilityLabel={title}
      className="mx-gutter max-h-[260px] overflow-hidden rounded-lg border border-border bg-float"
    >
      <ScrollView keyboardShouldPersistTaps="always" contentContainerClassName="gap-[2px] p-[10px]">
        {title !== undefined && <Text className="text-caption text-text-3">{title}</Text>}
        {loading ? (
          <Text testID={`${testID}-loading`} className="text-label text-text-3">
            <Trans>Loading…</Trans>
          </Text>
        ) : options.length === 0 ? (
          <Text testID={`${testID}-empty`} className="text-label text-text-3">
            {emptyText ?? ""}
          </Text>
        ) : (
          options.map((option) => (
            <Pressable
              key={option.id}
              testID={`${testID}-option-${option.id}`}
              accessibilityRole="button"
              accessibilityState={{ disabled: option.disabled === true, selected: option.selected }}
              disabled={option.disabled === true}
              onPress={() => onPick(option)}
              className={`min-h-[36px] gap-[2px] rounded-md px-[6px] py-[4px] ${
                option.disabled === true ? "opacity-50" : "active:bg-fill"
              }`}
            >
              <View className="flex-row items-center gap-[8px]">
                <Text className="shrink-0 text-body font-semibold text-foreground">
                  {option.label}
                </Text>
                {option.hint !== undefined && option.hint !== "" && (
                  <Text className="min-w-0 flex-1 text-label text-text-3" numberOfLines={1}>
                    {option.hint}
                  </Text>
                )}
                {option.selected === true && (
                  <Icon name="checkmark" size={14} color={colors.text3} />
                )}
              </View>
              {option.note !== undefined && (
                <Text className="pl-[2px] text-caption text-text-3">{option.note}</Text>
              )}
            </Pressable>
          ))
        )}
        {footer}
      </ScrollView>
    </View>
  );
}
