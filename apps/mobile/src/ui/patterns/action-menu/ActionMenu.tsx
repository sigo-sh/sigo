// 动作型 pull-down 菜单原语（SIGLA-1955）——点一下弹出一组带字形的动作项，选哪项触发哪项（不打勾，区别于 `Menu` 的单选）。
//
// 底座 = `@expo/ui` 的 SwiftUI `Menu` + `Button(systemImage:)`；Android 退化成动作列表 `ChoiceSheet`（无选中值，不画图标），
// 同 `ContextMenu` 的退化方式：回调在原生 sheet 关闭完成后才落（动作常接着导航 / 开别的 sheet）。
//
// 🔒 触发件只放纯视觉（图标 / Text / View），别放 Pressable：iOS 上点按由 SwiftUI Menu 接；Android 上外层 Pressable 已接好 onPress。
import type { ComponentProps, ReactElement } from "react";
import { Platform, Pressable } from "react-native";
import { RNHostView, Button as SwiftButton, Menu as SwiftMenu } from "@expo/ui/swift-ui";
import {
  accessibilityIdentifier,
  accessibilityLabel as swiftAccessibilityLabel,
} from "@expo/ui/swift-ui/modifiers";

import { Sheet } from "../../infra/sheet/Sheet";
import { useSheet } from "../../infra/sheet/useSheet";
import { SwiftUIHost } from "../../infra/swift-ui-host/SwiftUIHost";
import { ChoiceSheet } from "../choice-sheet/ChoiceSheet";

export interface ActionMenuAction<K extends string> {
  readonly key: K;
  readonly label: string;
  /** iOS 行首 SF Symbol（Android sheet 不画图标）。 */
  readonly systemImage?: ComponentProps<typeof SwiftButton>["systemImage"];
  /** `short` = 破坏性动作（Clear history / Block / Report），系统画红字。 */
  readonly tone?: "short";
}

interface ActionMenuProps<K extends string> {
  /** Android sheet 标题。 */
  readonly title: string;
  readonly actions: ReadonlyArray<ActionMenuAction<K>>;
  readonly onAction: (key: K) => void;
  /** 触发件落 `testID`；Android sheet 行 = `${testID}-${key}`。 */
  readonly testID: string;
  readonly accessibilityLabel?: string;
  /** 触发件（纯视觉，见文件头）。 */
  readonly children: ReactElement;
}

export function ActionMenu<K extends string>(props: ActionMenuProps<K>) {
  return Platform.OS === "ios" ? <IosActionMenu {...props} /> : <SheetActionMenu {...props} />;
}

function IosActionMenu<K extends string>({
  actions,
  onAction,
  testID,
  accessibilityLabel,
  children,
}: ActionMenuProps<K>) {
  return (
    <SwiftUIHost matchContents>
      <SwiftMenu
        label={<RNHostView matchContents>{children}</RNHostView>}
        modifiers={[
          accessibilityIdentifier(testID),
          ...(accessibilityLabel === undefined
            ? []
            : [swiftAccessibilityLabel(accessibilityLabel)]),
        ]}
      >
        {actions.map((action) => (
          <SwiftButton
            key={action.key}
            label={action.label}
            systemImage={action.systemImage}
            role={action.tone === "short" ? "destructive" : undefined}
            onPress={() => onAction(action.key)}
          />
        ))}
      </SwiftMenu>
    </SwiftUIHost>
  );
}

function SheetActionMenu<K extends string>({
  title,
  actions,
  onAction,
  testID,
  accessibilityLabel,
  children,
}: ActionMenuProps<K>) {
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
        accessibilityLabel={accessibilityLabel}
        onPress={() => void open()}
      >
        {children}
      </Pressable>
      <Sheet controller={sheet} testID={`${testID}-native-sheet`}>
        <ChoiceSheet
          title={title}
          options={actions.map((action) => ({
            value: action.key,
            label: action.label,
            ...(action.tone === undefined ? {} : { tone: action.tone }),
          }))}
          testID={testID}
          onSelect={sheet.confirm}
        />
      </Sheet>
    </>
  );
}
