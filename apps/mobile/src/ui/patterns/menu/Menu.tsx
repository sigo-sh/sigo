// pull-down 菜单原语（SIGLA-1677）——「点一下弹出选项、当前档打勾」的 iOS 原生 `UIMenu`。
//
// 底座 = `@expo/ui` 的 SwiftUI `Menu` + inline `Picker`（勾选由系统画），SDK 57 矩阵内①态（ADR-0126）；
// 票面原定的 zeego 及其钉死的三个 peer 近 12 个月零发版，判据④ 否决。
// Android 退化成 `ChoiceSheet`：点触发件开本件自持的原生 sheet（ADR-0233），选中即关（原生菜单本就选完即收），
// 回调在原生关闭完成后才落——回调里再开别的 sheet / 确认面时当前这张已离场。触发件本身住在 sheet 里时
// （Routine 表单），这张 sheet 声明在父 body 子树内 ⇒ 叠放其上，父表单保持挂载、本地态不丢。
//
// 🔒 触发件只放纯视觉（Text / View / 图标），**别放 Pressable**：iOS 上点按由 SwiftUI Menu 接，
// 里层再接一个 RN 点按会抢走手势；Android 上外层 Pressable 已接好 onPress。
import type { ReactElement } from "react";
import { Platform, Pressable } from "react-native";
import { Picker, RNHostView, Menu as SwiftMenu, Text as SwiftText } from "@expo/ui/swift-ui";
import {
  accessibilityIdentifier,
  pickerStyle,
  accessibilityLabel as swiftAccessibilityLabel,
  tag,
  tint,
} from "@expo/ui/swift-ui/modifiers";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Sheet } from "../../infra/sheet/Sheet";
import { useSheet } from "../../infra/sheet/useSheet";
import { SwiftUIHost } from "../../infra/swift-ui-host/SwiftUIHost";
import { ChoiceSheet, type ChoiceOption } from "../choice-sheet/ChoiceSheet";

/** 菜单项：只有标签——系统菜单行装不下 ChoiceSheet 那种说明句。 */
export type MenuOption<T extends string> = Pick<ChoiceOption<T>, "value" | "label" | "testID">;

interface MenuProps<T extends string> {
  /** Android sheet 标题；iOS 作 Picker 的读屏名（inline 样式下不显示）。 */
  readonly title: string;
  readonly options: ReadonlyArray<MenuOption<T>>;
  readonly value: T;
  readonly onSelect: (value: T) => void;
  /** 触发件落 `testID`；Android sheet 沿用同一前缀（行 = `${testID}-${value}`）。 */
  readonly testID: string;
  /** 读屏名；不给则读触发件里的可见文字（如「30D」缺上下文时补「Snapshot range: 30D」）。 */
  readonly accessibilityLabel?: string;
  /** 触发件（纯视觉，见文件头）。 */
  readonly children: ReactElement;
}

export function Menu<T extends string>(props: MenuProps<T>) {
  return Platform.OS === "ios" ? <IosMenu {...props} /> : <SheetMenu {...props} />;
}

function IosMenu<T extends string>({
  title,
  options,
  value,
  onSelect,
  testID,
  accessibilityLabel,
  children,
}: MenuProps<T>) {
  const colors = useThemeColors();
  return (
    <SwiftUIHost matchContents>
      {/* testID 挂系统按钮本身：Host 的 RN testID 在 iOS 27 不进 a11y 树（SIGLA-1689 实测），同 Segmented */}
      <SwiftMenu
        label={<RNHostView matchContents>{children}</RNHostView>}
        modifiers={[
          accessibilityIdentifier(testID),
          ...(accessibilityLabel === undefined
            ? []
            : [swiftAccessibilityLabel(accessibilityLabel)]),
        ]}
      >
        <Picker<T>
          label={title}
          selection={value}
          onSelectionChange={onSelect}
          // 选中勾走 `--primary`，不用系统默认 systemBlue，也不用品牌青。
          modifiers={[pickerStyle("inline"), tint(colors.primary)]}
        >
          {options.map((option) => (
            <SwiftText key={option.value} modifiers={[tag(option.value)]}>
              {option.label}
            </SwiftText>
          ))}
        </Picker>
      </SwiftMenu>
    </SwiftUIHost>
  );
}

function SheetMenu<T extends string>({
  title,
  options,
  value,
  onSelect,
  testID,
  accessibilityLabel,
  children,
}: MenuProps<T>) {
  const sheet = useSheet<T>();
  const open = async () => {
    const outcome = await sheet.present();
    if (outcome.status === "confirmed") onSelect(outcome.value);
  };
  return (
    <>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={() => void open()}
      >
        {children}
      </Pressable>
      <Sheet controller={sheet} testID={`${testID}-native-sheet`}>
        <ChoiceSheet
          title={title}
          options={options}
          value={value}
          testID={testID}
          onSelect={sheet.confirm}
        />
      </Sheet>
    </>
  );
}
