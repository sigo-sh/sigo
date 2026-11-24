// 分段控件 —— 互斥切换用（时间区间、订单类型、表单形态）。
// iOS / Android 共用同一 JS 自绘件：选中态填充 + 分段等宽；平台原生 SwiftUI 分段归 HERD-20。
// 读屏语义默认 `radio`（容器 radiogroup、状态 checked）；切整块内容时传 `tab`。
import { Pressable, Text, View } from "react-native";

type Option<Value extends string> = Value | { value: Value; label: string };

interface SegmentedProps<Value extends string> {
  options: readonly Option<Value>[];
  value: Value;
  onChange: (value: Value) => void;
  /** 紧凑档（Android 自绘件；iOS 系统分段各档同高）。 */
  small?: boolean;
  /** 只收布局类（外边距 / flex / 宽度），不得覆盖轨道底色、圆角、内边距。 */
  className?: string;
  /**
   * a11y 语义，默认 `radio`（选一个参数值，容器 radiogroup、状态 checked）；
   * 切的是下方整块内容时传 `tab`（容器 tablist、状态 selected）。
   */
  accessibilityRole?: "radio" | "tab";
  /**
   * 逐档测试锚点前缀：给了就往每个分段挂 `${testID}-${value}`，选中档另加 `-checked-${value}`。
   */
  testID?: string;
}

const SEGMENT_HIT_SLOP = { top: 6, bottom: 6 } as const;

const optValue = <Value extends string>(o: Option<Value>): Value =>
  typeof o === "string" ? o : o.value;
const optLabel = <Value extends string>(o: Option<Value>): string =>
  typeof o === "string" ? o : o.label;

export function Segmented<Value extends string>({
  options,
  value,
  onChange,
  small,
  testID,
  className,
  accessibilityRole = "radio",
}: SegmentedProps<Value>) {
  return (
    <View
      accessibilityRole={accessibilityRole === "tab" ? "tablist" : "radiogroup"}
      className={`flex-row gap-0.5 rounded-full bg-fill-2 p-[3px] ${className ?? ""}`}
    >
      {options.map((o) => {
        const val = optValue(o);
        const on = val === value;
        return (
          <Pressable
            key={val}
            testID={testID === undefined ? undefined : `${testID}-${val}`}
            accessibilityRole={accessibilityRole}
            accessibilityState={
              accessibilityRole === "tab" ? { selected: on } : { checked: on }
            }
            // 段高不足 44pt：竖向外扩触区（横向与相邻段相接，不外扩）。
            hitSlop={SEGMENT_HIT_SLOP}
            onPress={() => onChange(val)}
            className={`flex-1 items-center justify-center rounded-full ${small ? "px-1 py-1.5" : "px-1.5 py-2"} ${on ? "bg-chip" : ""}`}
          >
            <Text
              testID={
                testID === undefined || !on
                  ? undefined
                  : `${testID}-checked-${val}`
              }
              className={`${small ? "text-label" : "text-body"} ${on ? "text-foreground font-bold" : "text-muted-foreground font-medium"}`}
            >
              {optLabel(o)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
