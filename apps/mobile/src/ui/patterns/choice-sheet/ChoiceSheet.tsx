// 单选下沉 sheet 原语（SIGLA-796）——全仓「一列选项 + 当前档打勾」的唯一门：Preferences 的
// Theme / Language（纯标签）与交易票据的 Size unit / Time in Force（标签 + 说明句）共用同一份。
// 不传 `value` 即动作列表（无选中态，SIGLA-1677）：`Menu` / `ContextMenu` 在 Android 上退化到这里。
//
// 高度模型 = fitToContents（原生 `auto` detent）：根节点禁 flex-1，短列表 `.map()` 不走
// SheetFlashList——虚拟化要固定视口（large 档），短列表撑不出 auto 高度。
// 选项多过约 70% 屏高时 ScrollView 封顶内滚，标题钉住。原生 sheet（ADR-0233）内经 `SheetScrollView` 登记为 scrollable。
//
// 🔒 **本件不负责关闭**（ADR-0063「sheet body 纯视觉」）：选中只回调，关不关由容器裁决——
// 票据侧的选择可能被 order-ticket 不变量拒绝（拒了就不该关），本地偏好则选完即关。
import type { ReactNode } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { toneClass, type TextTone } from "../../foundation/toneClass";
import { sheetBodyListMaxHeight } from "../../infra/sheet/nativeSheetMetrics";
import { SheetScrollView } from "../../infra/sheet/SheetScrollView";
import { Icon } from "../../primitives/icon/Icon";
import { SheetHeader } from "../sheet-header/SheetHeader";

export interface ChoiceOption<T extends string> {
  readonly value: T;
  readonly label: string;
  /** 可选说明句（稿的 Size unit / Time in Force 两面有，Preferences 两行没有）。 */
  readonly description?: string;
  /** 覆盖派生的 `${testID}-${value}`——档位词汇是协议大小写（`Gtc`）时用它落回 kebab。 */
  readonly testID?: string;
  /** 语义色；`short` = 破坏性动作（删除 / 停用），选中态的主色优先。 */
  readonly tone?: Extract<TextTone, "short">;
}

interface ChoiceSheetProps<T extends string> {
  readonly title: ReactNode;
  readonly options: ReadonlyArray<ChoiceOption<T>>;
  /** 当前档；不传即动作列表——行是 menuitem、无勾无选中态。 */
  readonly value?: T;
  readonly onSelect: (value: T) => void;
  /** 命名前缀：容器落 `${testID}-sheet`，每行落 `${testID}-${value}`。 */
  readonly testID: string;
  /** 标题行右侧动作（如 Number formatting 的一键 Reset）；同选项一样只回调、不自关。 */
  readonly headerRight?: ReactNode;
  /** 选项列表下方的脚注（稿 APR range 的口径说明）；纯展示，不参与选择。 */
  readonly footer?: ReactNode;
}

export function ChoiceSheet<T extends string>({
  title,
  options,
  value,
  onSelect,
  testID,
  headerRight,
  footer,
}: ChoiceSheetProps<T>) {
  const colors = useThemeColors();
  const { height } = useWindowDimensions();
  const listMaxHeight = sheetBodyListMaxHeight(height);
  const isActionList = value === undefined;

  return (
    <View testID={`${testID}-sheet`} accessibilityRole={isActionList ? "menu" : "radiogroup"}>
      <SheetHeader title={title} right={headerRight} />
      <SheetScrollView
        underHeader
        style={{ maxHeight: listMaxHeight }}
        contentContainerClassName="px-5"
      >
        {options.map((item) => {
          const selected = item.value === value;
          return (
            <Pressable
              key={item.value}
              testID={item.testID ?? `${testID}-${item.value}`}
              accessibilityRole={isActionList ? "menuitem" : "radio"}
              accessibilityState={isActionList ? undefined : { selected }}
              accessibilityLabel={item.label}
              accessibilityHint={item.description}
              onPress={() => onSelect(item.value)}
              className={
                item.description === undefined
                  ? "flex-row items-center justify-between gap-3 py-3.5"
                  : "flex-row items-start justify-between gap-3 py-3.5"
              }
            >
              <View className="flex-1">
                <Text
                  className={`text-title font-bold ${selected ? "text-primary" : toneClass(item.tone)}`}
                >
                  {item.label}
                </Text>
                {item.description !== undefined && (
                  <Text className="font-normal mt-0.5 text-label leading-relaxed text-text-3">
                    {item.description}
                  </Text>
                )}
              </View>
              {selected && <Icon name="checkmark" size={18} color={colors.primary} />}
            </Pressable>
          );
        })}
      </SheetScrollView>
      {footer !== undefined && (
        <Text className="font-normal px-5 pt-1.5 text-label leading-[18px] text-text-3">
          {footer}
        </Text>
      )}
    </View>
  );
}
