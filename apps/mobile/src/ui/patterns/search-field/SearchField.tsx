// 「搜索输入框」的唯一实现（ADR-0136 决策 4；sheet 内外合一为一件）。与盒式件（`Field`）同构：
// 外框度量 / 槽位编排在这里一份，输入本体是 `Input`（宿主差异收在它内部，ADR-0176）。
//
// 为什么搜索框是**另一个原语**而不是盒式件的一档：盒式件换代成浮动 label 之后，label 会占住输入位，
// 与「左放大镜 + 即时过滤」的搜索语义打架；稿里三处搜索框也没走 `FloatField`（ADR-0136 决策 4）。
//
// 形态照稿（screen-markets.jsx:78-112 · screen-transfer.jsx:750-781）：填充底 fill-2 · 圆角 12 ·
// 左放大镜常驻 · gap 9 · 左右内距 13 · 有值时出清除 ×。两处稿的高度靠 padding 撑出 ~35-40，本件收成
// 固定 44（`h-11`）：RN 的 padding 撑高在两平台不一致，且 44 是 iOS HIG 的最小可点区域下限。
//
// 契约上比盒式件更窄，是有意的：
//   - `placeholder` 同时充当读屏可访问名（搜索框无可见 label），调用方不必写第二遍文案；
//   - 清除 × 由本件自己接到 `onChangeText("")`，不开 `onClear` 槽——三处「点 × 回空态」由构造保证；
//   - `autoCorrect` / `accessibilityRole="search"` 内部钉死，消费点不准各写各的。
import type { ReactNode } from "react";
import { Pressable, View, type TextInputProps } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { iosMetrics } from "../../../platform/theme/shape.generated";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { capsuleShape } from "../../foundation/radius";
import { Icon } from "../../primitives/icon/Icon";
import { Input } from "../../primitives/input/Input";

// 44pt 搜索框：胶囊（iOS 26+ 搜索框形状，ADR-0203 决策 5），高度与圆角同源（`capsuleShape`）。
const SEARCH_BOX_SHAPE = capsuleShape(iosMetrics["search-field"]);

export interface SearchFieldProps {
  value: string;
  onChangeText: (text: string) => void;
  /** 提示语；同时充当读屏可访问名（搜索框无可见 label，故两者同一句文案）。 */
  placeholder: string;
  /** 容器透传（flex 分配 / 外边距）。 */
  className?: string;
  /** 输入本体的 testID（UI flow 定位用）。 */
  testID?: string;
  /** 清除键的 testID（UI flow 定位用）。 */
  clearTestID?: string;
  /** 默认 none；市场选择器按 coin 符号匹配，故那处传 characters。 */
  autoCapitalize?: TextInputProps["autoCapitalize"];
  returnKeyType?: TextInputProps["returnKeyType"];
  onSubmitEditing?: () => void;
  /** 框内最右的附件（市场选择器的 `Strict ⌄` 入口）；出不出由调用方裁决，本件只负责摆位。 */
  trailing?: ReactNode;
  /** 挂载即聚焦弹键盘（统一搜索页：打开就是为了输入）；常驻在列表头的搜索框别开。 */
  autoFocus?: boolean;
}

export function SearchField({
  value,
  onChangeText,
  placeholder,
  className,
  testID,
  clearTestID,
  autoCapitalize = "none",
  returnKeyType,
  onSubmitEditing,
  trailing,
  autoFocus,
}: SearchFieldProps) {
  const colors = useThemeColors();
  const { t } = useLingui();

  // gap 与内距恒定：清除键出现只该占掉输入的宽度，不该让放大镜与文字横向跳一下（同 Field 的教训）。
  const box = ["flex-row items-center gap-[9px] bg-fill-2 px-[13px]", className]
    .filter(Boolean)
    .join(" ");

  return (
    <View className={box} style={SEARCH_BOX_SHAPE}>
      <Icon accessible={false} name="search" size={17} color={colors.text3} />
      <Input
        {...(testID === undefined ? {} : { testID })}
        accessibilityRole="search"
        accessibilityLabel={placeholder}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        {...(returnKeyType === undefined ? {} : { returnKeyType })}
        {...(onSubmitEditing === undefined ? {} : { onSubmitEditing })}
        {...(autoFocus === true ? { autoFocus } : {})}
        className="min-w-0 flex-1 p-0 text-title text-foreground"
      />
      {value.length > 0 && (
        <Pressable
          {...(clearTestID === undefined ? {} : { testID: clearTestID })}
          accessibilityRole="button"
          accessibilityLabel={t`Clear search`}
          hitSlop={8}
          onPress={() => onChangeText("")}
        >
          <Icon accessible={false} name="close" size={15} color={colors.text3} />
        </Pressable>
      )}
      {trailing}
    </View>
  );
}
