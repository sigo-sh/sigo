// 破坏性动作确认门：iOS 系统 action sheet（说明 + 红色确认 + 独立取消）；Android 系统 Alert。
// 只在点确认时回调；取消 / 点背景都不回调。删除类不可撤销动作一律走它。
import { ActionSheetIOS, Alert, Platform } from "react-native";

import { useResolvedTheme } from "../../../platform/theme/themeState.ts";

export interface ConfirmDestructiveRequest {
  /** 说明句：做什么、连带删什么、能不能撤销。 */
  readonly message: string;
  /** 可选标题（iOS action sheet 的粗体首行）。 */
  readonly title?: string;
  /** 红色确认键（动词 + 对象）。 */
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
  /** 可选的第二个破坏性选项，排在确认键之后、取消之前，同样标红。 */
  readonly alternative?: { readonly label: string; readonly onPress: () => void };
  /** 取消键文案，默认「取消」。 */
  readonly cancelLabel?: string;
}

export function useConfirmDestructive(): (request: ConfirmDestructiveRequest) => void {
  const theme = useResolvedTheme();
  return ({ message, title, confirmLabel, onConfirm, alternative, cancelLabel = "Cancel" }) => {
    if (Platform.OS === "ios") {
      const options =
        alternative === undefined
          ? [confirmLabel, cancelLabel]
          : [confirmLabel, alternative.label, cancelLabel];
      ActionSheetIOS.showActionSheetWithOptions(
        {
          ...(title === undefined ? {} : { title }),
          message,
          options,
          destructiveButtonIndex: alternative === undefined ? 0 : [0, 1],
          cancelButtonIndex: options.length - 1,
          userInterfaceStyle: theme,
        },
        (index) => {
          if (index === 0) onConfirm();
          else if (index === 1 && alternative !== undefined) alternative.onPress();
        },
      );
      return;
    }
    Alert.alert(title ?? confirmLabel, message, [
      { text: cancelLabel, style: "cancel" },
      { text: confirmLabel, style: "destructive", onPress: onConfirm },
      ...(alternative === undefined
        ? []
        : [
            {
              text: alternative.label,
              style: "destructive" as const,
              onPress: alternative.onPress,
            },
          ]),
    ]);
  };
}
