// Colors 屏（SIGLA-803，按设计稿 `screen-colors.jsx` 落地）—— 从 Appearance 页的
// "Colors" 行进入。三段结构：实时预览卡（跟当前配色变色）· Direction（冷暖轴）· Palette（三档配色）。
// 无卡片外边框，选项走填充面 + 组内细分隔线（设计系统持久偏好，见票面「遵循设计系统的持久偏好」）。
//
// 屏级选项卡片（`OptionRow`）不复用 `ChoiceSheet`——那是纯文本单选下沉 sheet，本屏每个选项都要带
// 图形预览（箭头对 / 蜡烛图），且是全屏而非 sheet，故新建屏级组件（票面已裁决「现有浮层不能复用」）。
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  COLOR_PREFERENCES,
  resolveFillTones,
  setColorPreference,
  setUpTone,
  UP_TONES,
  useColorPreference,
  useUpTone,
  type ColorPreference,
  type UpTone,
} from "@sigla/trade-settings";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { ArrowPair, CandlePreview, Card, Header, Icon, Screen, SectionTitle, Tag } from "../../ui";

/** 每档配色的色名（人话，用于 Direction 文案随档变，票面 AC5）。 */
function usePaletteColorNames(): Record<ColorPreference, { cool: string; warm: string }> {
  const { t } = useLingui();
  return {
    classic: { cool: t`Green`, warm: t`Red` },
    brand: { cool: t`Teal`, warm: t`Red` },
    colorblind: { cool: t`Blue`, warm: t`Orange` },
  };
}

interface OptionRowProps {
  selected: boolean;
  title: string;
  description?: string;
  preview: ReactNode;
  last?: boolean;
  onPress: () => void;
  testID: string;
}

function OptionRow({
  selected,
  title,
  description,
  preview,
  last,
  onPress,
  testID,
}: OptionRowProps) {
  const colors = useThemeColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={title}
      onPress={onPress}
      className={`flex-row items-center gap-3 px-[15px] py-3.5 ${selected ? "bg-fill" : ""} ${
        last ? "" : "border-b border-hair"
      }`}
    >
      <View
        className={`h-[20px] w-[20px] items-center justify-center rounded-full ${
          selected ? "bg-foreground" : "bg-chip"
        }`}
      >
        {selected && <Icon name="checkmark" size={13} color={colors.background} />}
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-title font-semibold text-foreground">{title}</Text>
        {description !== undefined && (
          <Text className="mt-0.5 text-label leading-[16px] text-muted-foreground">
            {description}
          </Text>
        )}
      </View>
      <View className="shrink-0">{preview}</View>
    </Pressable>
  );
}

export function ColorsScreen() {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const preference = useColorPreference();
  const upTone = useUpTone();
  const colorNames = usePaletteColorNames();

  const paletteLabels: Record<ColorPreference, { title: string; description: string }> = {
    classic: { title: t`Classic`, description: t`Standard market green and red` },
    brand: { title: t`Brand`, description: t`Sigla teal against red` },
    colorblind: {
      title: t`Colorblind-safe`,
      description: t`Blue and orange — readable with red-green color vision deficiency`,
    },
  };
  const upName = colorNames[preference].cool;
  const downName = colorNames[preference].warm;
  const directionLabels: Record<UpTone, { title: string; description: string }> = {
    cool: {
      title: i18n._(msg({ message: `${ph({ upName })} up · ${ph({ downName })} down` })),
      description: t`Common outside Greater China`,
    },
    warm: {
      title: i18n._(msg({ message: `${ph({ downName })} up · ${ph({ upName })} down` })),
      description: t`Common in Greater China markets`,
    },
  };

  return (
    <Screen surface="grouped">
      <Header title={t`Colors`} />
      <View className="flex-1 px-gutter pb-7">
        {/* 实时预览卡：跟当前配色（非候选项）实时变色 */}
        <Card pad="md" className="mt-1 flex-row items-center gap-4">
          <View className="min-w-0 flex-1">
            <Text className="text-label font-semibold text-text-3">BTC-USD</Text>
            <Text className="mt-1 font-mono text-headline font-bold tracking-tight text-long">
              +2.41%
            </Text>
            <Text className="mt-0.5 font-mono text-body font-semibold text-short">−1.08%</Text>
            <View className="mt-2.5 flex-row gap-1.5">
              <Tag tone="up">{t({ message: "LONG", context: "side-badge" })}</Tag>
              <Tag tone="down">{t({ message: "SHORT", context: "side-badge" })}</Tag>
            </View>
          </View>
          <CandlePreview up={colors.long} down={colors.short} width={132} height={92} />
        </Card>

        <SectionTitle>{t`Direction`}</SectionTitle>
        <Card pad="none">
          {UP_TONES.map((tone, index) => {
            const fill = resolveFillTones(preference, tone);
            return (
              <OptionRow
                key={tone}
                testID={`direction-option-${tone}`}
                selected={upTone === tone}
                onPress={() => setUpTone(tone)}
                title={directionLabels[tone].title}
                description={directionLabels[tone].description}
                last={index === UP_TONES.length - 1}
                preview={<ArrowPair up={fill.long} down={fill.short} />}
              />
            );
          })}
        </Card>

        <SectionTitle>{t`Palette`}</SectionTitle>
        <Card pad="none">
          {COLOR_PREFERENCES.map((option, index) => {
            const fill = resolveFillTones(option, upTone);
            return (
              <OptionRow
                key={option}
                testID={`palette-option-${option}`}
                selected={preference === option}
                onPress={() => setColorPreference(option)}
                title={paletteLabels[option].title}
                description={paletteLabels[option].description}
                last={index === COLOR_PREFERENCES.length - 1}
                preview={
                  <CandlePreview
                    up={fill.long}
                    down={fill.short}
                    width={88}
                    height={38}
                    count={9}
                  />
                }
              />
            );
          })}
        </Card>

        <Text className="mt-4 px-0.5 text-label leading-[18px] text-muted-foreground">
          {t`Applies to charts, order forms, P&L and position lists across the app. Accent color is set separately in Appearance.`}
        </Text>
      </View>
    </Screen>
  );
}
