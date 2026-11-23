// 按服务商分组的模型单选（稿 `mobile-bot-models-sheet-slot` / `-remove`）：改槽、断开时选替代、换 key 时改选模型共用。
import { Pressable, Text, View } from "react-native";

import type { ModelSlotChoice, SlotModelGroup } from "@sigla/model-access";
import { slotChoiceValue } from "@sigla/model-access/shell";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Card, Icon } from "../../../ui";
import { ProviderLogo } from "./ProviderLogo";

export function ModelChoiceGroups({
  label,
  groups,
  value,
  disabled,
  testIdPrefix,
  onChoose,
}: {
  readonly label: string;
  readonly groups: readonly SlotModelGroup[];
  readonly value: ModelSlotChoice | null;
  readonly disabled: boolean;
  readonly testIdPrefix: string;
  readonly onChoose: (choice: ModelSlotChoice) => void;
}) {
  const colors = useThemeColors();
  const selected = value === null ? null : slotChoiceValue(value);
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} className="gap-[14px]">
      {groups.map((group) => (
        <View key={group.credentialId} className="gap-[7px]">
          <View className="flex-row items-center gap-[6px] px-gutter">
            <ProviderLogo provider={group.provider} size={18} />
            <Text className="text-label text-muted-foreground">{group.label}</Text>
          </View>
          <Card pad="none" radius="grouped" className="overflow-hidden">
            {group.models.map((model, index) => {
              const next = { credentialId: group.credentialId, modelId: model.modelId };
              const on = slotChoiceValue(next) === selected;
              return (
                <Pressable
                  key={model.modelId}
                  testID={`${testIdPrefix}-${model.modelId}`}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on, disabled }}
                  disabled={disabled}
                  className={`min-h-[44px] flex-row items-center px-gutter ${index === group.models.length - 1 ? "" : "border-b border-hair"}`}
                  onPress={() => onChoose(next)}
                >
                  <Text className="flex-1 text-title text-foreground">{model.label}</Text>
                  {on && <Icon name="checkmark" size={18} color={colors.primary} />}
                </Pressable>
              );
            })}
          </Card>
        </View>
      ))}
    </View>
  );
}
