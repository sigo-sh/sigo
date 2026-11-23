// 长按上下文菜单原语（SIGLA-1677）——iOS 原生 `UIContextMenuInteraction`：长按内容浮起预览 + 动作列表。
//
// 底座 = `@expo/ui` 的 SwiftUI `ContextMenu`（Trigger / Preview / Items 三槽），SDK 57 矩阵内①态（ADR-0126）；
// 票面原定的 zeego 判据④ 否决（见 `Menu`）。动作 `tone: "short"` ⇒ 系统 destructive 角色（红字）。
// Android 退化成动作列表 `ChoiceSheet`（无选中值）：长按开本件自持的原生 sheet（ADR-0233），选中即关，`onAction`
// 在原生关闭完成后才落（动作常接着开确认面 / 别的 sheet）；Android 没有预览，`preview` 不渲染。
//
// 短按另有去处（如点行进详情）就传 `onPress`，内容本身保持纯视觉——别在 children 里再放 Pressable。
// 宽度撑满容器（块级），高度随内容。
import { useState, type ComponentProps, type ReactElement } from "react";
import { Platform, Pressable, View } from "react-native";
import {
  RNHostView,
  Button as SwiftButton,
  ContextMenu as SwiftContextMenu,
} from "@expo/ui/swift-ui";

import { Sheet } from "../../infra/sheet/Sheet";
import { useSheet } from "../../infra/sheet/useSheet";
import { SwiftUIHost } from "../../infra/swift-ui-host/SwiftUIHost";
import { ChoiceSheet, type ChoiceOption } from "../choice-sheet/ChoiceSheet";

export interface ContextMenuAction<K extends string> {
  readonly key: K;
  readonly label: string;
  /** iOS 行首 SF Symbol（Android sheet 不画图标）。 */
  readonly systemImage?: ComponentProps<typeof SwiftButton>["systemImage"];
  /** `short` = 破坏性动作（删除 / 停用）。 */
  readonly tone?: ChoiceOption<K>["tone"];
}

interface ContextMenuProps<K extends string> {
  /** Android sheet 标题（通常是被操作对象的名字）。 */
  readonly title: string;
  readonly actions: ReadonlyArray<ContextMenuAction<K>>;
  readonly onAction: (key: K) => void;
  /** 长按浮起的预览（iOS only）；不传则系统直接拿内容本身做预览。 */
  readonly preview?: ReactElement;
  /** 短按动作；不传则短按无响应。 */
  readonly onPress?: () => void;
  /** 手指按下那一刻（意图预取用，如 bot 行按下就开始换票）；长按同样会先触发它。iOS 只在给了 `onPress` 时生效（没有可点件可挂）。 */
  readonly onPressIn?: () => void;
  /** 触发件根落 `testID`，sheet 行 = `${testID}-${key}`。 */
  readonly testID: string;
  /** 被长按的内容（纯视觉）。 */
  readonly children: ReactElement;
}

export function ContextMenu<K extends string>(props: ContextMenuProps<K>) {
  return Platform.OS === "ios" ? <IosContextMenu {...props} /> : <SheetContextMenu {...props} />;
}

function IosContextMenu<K extends string>({
  actions,
  onAction,
  preview,
  onPress,
  onPressIn,
  testID,
  children,
}: ContextMenuProps<K>) {
  // RN 内容在 SwiftUI 槽里拿不到父宽（RNHostView 按子树自身尺寸回报，横向贴内容会收成内容宽）：
  // Host 只纵向贴内容、横向吃 RN 布局，量到的宽度再显式给 Trigger 里的内容——列表行整行可长按。
  const [width, setWidth] = useState<number>();
  return (
    <View testID={testID} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <SwiftUIHost matchContents={{ vertical: true }}>
        <SwiftContextMenu>
          <SwiftContextMenu.Items>
            {actions.map((action) => (
              <SwiftButton
                key={action.key}
                label={action.label}
                systemImage={action.systemImage}
                role={action.tone === "short" ? "destructive" : undefined}
                onPress={() => onAction(action.key)}
              />
            ))}
          </SwiftContextMenu.Items>
          <SwiftContextMenu.Trigger>
            <RNHostView matchContents>
              <View
                testID={`${testID}-content`}
                style={width === undefined ? undefined : { width }}
              >
                {onPress === undefined ? (
                  children
                ) : (
                  <Pressable accessibilityRole="button" onPress={onPress} onPressIn={onPressIn}>
                    {children}
                  </Pressable>
                )}
              </View>
            </RNHostView>
          </SwiftContextMenu.Trigger>
          {preview !== undefined && (
            <SwiftContextMenu.Preview>
              <RNHostView matchContents>{preview}</RNHostView>
            </SwiftContextMenu.Preview>
          )}
        </SwiftContextMenu>
      </SwiftUIHost>
    </View>
  );
}

function SheetContextMenu<K extends string>({
  title,
  actions,
  onAction,
  onPress,
  onPressIn,
  testID,
  children,
}: ContextMenuProps<K>) {
  const sheet = useSheet<K>();
  const open = async () => {
    const outcome = await sheet.present();
    if (outcome.status === "confirmed") onAction(outcome.value);
  };
  return (
    <>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        onPress={onPress}
        onPressIn={onPressIn}
        onLongPress={() => void open()}
      >
        {children}
      </Pressable>
      <Sheet controller={sheet} testID={`${testID}-native-sheet`}>
        <ChoiceSheet
          title={title}
          options={actions.map((action) => ({
            value: action.key,
            label: action.label,
            tone: action.tone,
          }))}
          testID={testID}
          onSelect={sheet.confirm}
        />
      </Sheet>
    </>
  );
}
