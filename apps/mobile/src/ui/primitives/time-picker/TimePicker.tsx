// 紧凑时间选择器原语（SIGLA-1677）——iOS 原生 compact `UIDatePicker`（点胶囊弹系统滚轮浮层）。
//
// 底座 = `@react-native-community/datetimepicker`，钉 SDK 57 矩阵版本 9.1.0（①态，ADR-0126）。
// iOS 跟 App 主题档（`themeVariant`，不随系统外观）与主色（`accentColor`）。
// Android 没有 compact 形态：退化成显示当前时分的胶囊，点开走系统时间对话框（`DateTimePickerAndroid.open`）。
// 时分按 App 语言格式化，12 / 24 小时制跟随 locale（Android 对话框同源）。
import { Platform, Pressable, Text } from "react-native";
import { useLingui } from "@lingui/react";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";

import { useResolvedTheme } from "../../../platform/theme/themeState";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { verticalHitSlop } from "../../foundation/hitTarget";
import { capsuleShape } from "../../foundation/radius";

type MinuteInterval = 1 | 2 | 3 | 4 | 5 | 6 | 10 | 12 | 15 | 20 | 30;

interface TimePickerProps {
  /** 只取时分；日期部分原样带回。 */
  readonly value: Date;
  readonly onChange: (value: Date) => void;
  /** 读屏名（控件本身只有时间读数，不说明是什么时间）。 */
  readonly accessibilityLabel: string;
  readonly testID?: string;
  /** 分钟步进（如例程只按刻钟排），默认 1。 */
  readonly minuteInterval?: MinuteInterval;
}

export function TimePicker(props: TimePickerProps) {
  return Platform.OS === "ios" ? <IosTimePicker {...props} /> : <DialogTimePicker {...props} />;
}

function IosTimePicker({
  value,
  onChange,
  accessibilityLabel,
  testID,
  minuteInterval,
}: TimePickerProps) {
  const theme = useResolvedTheme();
  const colors = useThemeColors();
  return (
    <DateTimePicker
      value={value}
      mode="time"
      display="compact"
      themeVariant={theme}
      accentColor={colors.primary}
      minuteInterval={minuteInterval}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      onValueChange={(_event, next) => onChange(next)}
    />
  );
}

// Android 对话框触发胶囊：34 高，< 44 的命中区上下补足（ADR-0203）
const DIALOG_HEIGHT = 34;
const DIALOG_SHAPE = capsuleShape(DIALOG_HEIGHT);
const DIALOG_HIT_SLOP = verticalHitSlop(DIALOG_HEIGHT);

function DialogTimePicker({
  value,
  onChange,
  accessibilityLabel,
  testID,
  minuteInterval,
}: TimePickerProps) {
  const { i18n } = useLingui();
  const parts = new Intl.DateTimeFormat(i18n.locale, {
    hour: "numeric",
    minute: "2-digit",
  }).formatToParts(value);
  const label = parts.map((part) => part.value).join("");
  // 有 dayPeriod（AM / 下午）即 12 小时制；对话框跟胶囊同源，不落回设备设置
  const is24Hour = !parts.some((part) => part.type === "dayPeriod");
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={() =>
        DateTimePickerAndroid.open({
          value,
          mode: "time",
          is24Hour,
          minuteInterval,
          onValueChange: (_event, next) => onChange(next),
        })
      }
      hitSlop={DIALOG_HIT_SLOP}
      style={DIALOG_SHAPE}
      className="items-center justify-center bg-fill-2 px-3"
    >
      <Text className="font-mono-semibold text-body text-foreground">{label}</Text>
    </Pressable>
  );
}
