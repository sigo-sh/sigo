// 策略页的 ⓘ（SIGLA-1883，大佬 2026-11-09：说明不铺在页面上，收进 ⓘ 点开看）：标题后一个 13pt 的 info 图标，点开 InfoSheet。
// sheet 由声明它的屏持有（ADR-0233），一屏一只，按话题换内容。
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon, InfoSheet, SectionTitle, Sheet, type SubjectSheet } from "../../ui";

export interface StrategyInfoTopic {
  readonly title: string;
  readonly description: string;
}

/** 标题后的 ⓘ：视觉 13pt，命中区补到 24。 */
export function InfoButton({
  label,
  onPress,
  testID,
}: {
  /** 读屏名（「About …」）。 */
  readonly label: string;
  readonly onPress: () => void;
  readonly testID?: string;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
      className="items-center justify-center"
    >
      <Icon name="information-circle-outline" size={13} color={colors.text3} />
    </Pressable>
  );
}

export function StrategyInfoSheet({
  sheet,
}: {
  readonly sheet: SubjectSheet<StrategyInfoTopic, void>;
}) {
  return (
    <Sheet controller={sheet.controller} testID="strategy-info-native-sheet">
      {sheet.subject !== null && (
        <InfoSheet
          title={sheet.subject.title}
          description={sheet.subject.description}
          onClose={sheet.controller.cancel}
          bodyTestID="strategy-info-body"
          closeTestID="strategy-info-close"
        />
      )}
    </Sheet>
  );
}

/**
 * 句首大写的分组标题（kit SectionTitle，同 App 偏好页）+ ⓘ + 右侧附加。2026-11-18 策略 UI 评审后策略各屏统一用它
 *（原全大写的 GroupHeader 已删）。
 */
export function SectionHeader({
  title,
  info,
  trailing,
}: {
  readonly title: string;
  readonly info?: ReactNode;
  readonly trailing?: ReactNode;
}) {
  return (
    <View className="flex-row items-end gap-[2px]">
      <SectionTitle>{title}</SectionTitle>
      {info === undefined ? null : (
        <View className="mb-2 h-[18px] w-6 items-center justify-center">{info}</View>
      )}
      <View className="flex-1" />
      {trailing === undefined ? null : <View className="mx-1 mb-2">{trailing}</View>}
    </View>
  );
}
