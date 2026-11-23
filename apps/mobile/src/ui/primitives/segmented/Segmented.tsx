// 原语 · 分段控件（mobile-ui-kit issue 02）—— Buy/Sell、时间区间、订单类型这类互斥切换用。
// iOS 走 `@expo/ui` 的 SwiftUI `Picker(.segmented)`（SIGLA-1689 / ADR-0203 决策 2：胶囊轨、玻璃选中块归系统；
// iOS 27 视觉轨 32 / 选中块 28，布局框 31，FINDINGS §8 / SIGLA-1725），段文字随系统字体；
// 读屏语义由系统给（段 = 带 selected 特征的按钮），`accessibilityRole` 只作用于 Android；
// `small` 也只作用于 Android：系统 segmented 在 mini / small / regular 档同高（iOS 26.5 / 27.0 实测布局框同为 31），
// 只有 large / extraLarge 档变高（布局框 48、视觉 49），本件不设 controlSize，恒为 regular。
// Android 退化成下面的 JS 自绘件（对照 ui.jsx `Segmented`：选中态填充 + 阴影，可 small）。
import { Platform, Pressable, Text, View } from "react-native";
import { Picker, Text as SwiftText } from "@expo/ui/swift-ui";
import { accessibilityIdentifier, pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";

import { useThemeElevation } from "../../../platform/theme/useThemeElevation";
import { SwiftUIHost } from "../../infra/swift-ui-host/SwiftUIHost";

type Option<Value extends string> = Value | { value: Value; label: string };

interface SegmentedProps<Value extends string> {
  options: readonly Option<Value>[];
  value: Value;
  onChange: (value: Value) => void;
  small?: boolean;
  /** 只收布局类（外边距 / flex / 宽度），不得覆盖轨道底色、圆角、内边距。 */
  className?: string;
  /**
   * a11y 语义，默认 `radio`（选一个参数值，容器 radiogroup、状态 checked）；
   * 切的是下方整块内容（表单形态 / 子视图）时传 `tab`（容器 tablist、状态 selected）。
   */
  accessibilityRole?: "radio" | "tab";
  /**
   * 逐档测试锚点前缀：给了就往每个分段挂 `${testID}-${value}`，选中档另加 `-checked-${value}`。
   * 不给则完全不挂——分段只有标签文本可定位，而同屏常有重名文本（如原生 header 标题
   * 与分段都叫 History），按文本点会点错（SIGLA-494 实测）。
   */
  testID?: string;
}

const SEGMENT_HIT_SLOP = { top: 6, bottom: 6 } as const;

const optValue = <Value extends string>(o: Option<Value>): Value =>
  typeof o === "string" ? o : o.value;
const optLabel = <Value extends string>(o: Option<Value>): string =>
  typeof o === "string" ? o : o.label;

export function Segmented<Value extends string>(props: SegmentedProps<Value>) {
  return Platform.OS === "ios" ? <IosSegmented {...props} /> : <JsSegmented {...props} />;
}

function IosSegmented<Value extends string>({
  options,
  value,
  onChange,
  testID,
  className,
}: SegmentedProps<Value>) {
  return (
    // 宽度由 RN 布局给（外层吃调用方的 flex / 宽度类），高度回填 SwiftUI 实测。
    <View className={className}>
      <SwiftUIHost matchContents={{ vertical: true }} testID={testID}>
        <Picker<Value>
          selection={value}
          onSelectionChange={onChange}
          modifiers={[pickerStyle("segmented")]}
        >
          {options.map((o) => {
            const val = optValue(o);
            return (
              <SwiftText
                key={val}
                // 一个段只能挂一个 identifier：选中段挂 `-checked-` 锚点（UI flow 断言当前档），其余挂点按锚点。
                modifiers={[
                  tag(val),
                  ...(testID === undefined
                    ? []
                    : [
                        accessibilityIdentifier(
                          val === value ? `${testID}-checked-${val}` : `${testID}-${val}`,
                        ),
                      ]),
                ]}
              >
                {optLabel(o)}
              </SwiftText>
            );
          })}
        </Picker>
      </SwiftUIHost>
    </View>
  );
}

function JsSegmented<Value extends string>({
  options,
  value,
  onChange,
  small,
  testID,
  className,
  accessibilityRole = "radio",
}: SegmentedProps<Value>) {
  const elevation = useThemeElevation();
  return (
    <View
      accessibilityRole={accessibilityRole === "tab" ? "tablist" : "radiogroup"}
      className={`bg-fill-2 flex-row gap-0.5 rounded-full p-[3px] ${className ?? ""}`}
    >
      {options.map((o) => {
        const val = optValue(o);
        const on = val === value;
        return (
          <Pressable
            key={val}
            testID={testID === undefined ? undefined : `${testID}-${val}`}
            accessibilityRole={accessibilityRole}
            accessibilityState={accessibilityRole === "tab" ? { selected: on } : { checked: on }}
            // 段高不足 44pt：竖向外扩触区（横向与相邻段相接，不外扩）。
            hitSlop={SEGMENT_HIT_SLOP}
            onPress={() => onChange(val)}
            className={`flex-1 items-center justify-center rounded-full ${small ? "px-1 py-1.5" : "px-1.5 py-2"} ${on ? "bg-chip" : ""}`}
            // 选中块 = 填充轨上的实心键（chip），light 靠 control 阴影浮起（ADR-0195 决策 5）。
            style={on ? { boxShadow: elevation.control } : undefined}
          >
            <Text
              testID={testID === undefined || !on ? undefined : `${testID}-checked-${val}`}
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
