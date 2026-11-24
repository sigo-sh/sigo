import type { ReactElement } from "react";
// 长按上下文菜单（Android / 非 iOS 退化）：长按开动作列表 ChoiceSheet，选中即关。
// Android 没有预览，preview 不渲染；短按若传了 onPress 仍可用。
import { Pressable } from "react-native";

import { Sheet } from "../../infra/sheet/Sheet.tsx";
import { useSheet } from "../../infra/sheet/useSheet.ts";
import { ChoiceSheet, type ChoiceOption } from "../choice-sheet/ChoiceSheet.tsx";

export interface ContextMenuAction<K extends string> {
  readonly key: K;
  readonly label: string;
  /** iOS 行首 SF Symbol（Android sheet 不画图标）。 */
  readonly systemImage?: string;
  readonly tone?: ChoiceOption<K>["tone"];
}

export interface ContextMenuProps<K extends string> {
  readonly title: string;
  readonly actions: ReadonlyArray<ContextMenuAction<K>>;
  readonly onAction: (key: K) => void;
  readonly preview?: ReactElement;
  readonly onPress?: () => void;
  readonly onPressIn?: () => void;
  readonly testID: string;
  readonly children: ReactElement;
}

export function ContextMenu<K extends string>({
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
            ...(action.tone === undefined ? {} : { tone: action.tone }),
          }))}
          testID={testID}
          onSelect={sheet.confirm}
        />
      </Sheet>
    </>
  );
}
