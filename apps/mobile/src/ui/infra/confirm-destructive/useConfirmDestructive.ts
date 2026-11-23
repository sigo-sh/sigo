// 破坏性动作的确认门（SIGLA-1680，稿 `mobile-bot-sheet-delete`）——iOS 系统 action sheet：一句说明 + 红色确认 +
// 独立 Cancel（`ActionSheetIOS` 原生 UIAlertController，HIG 的破坏性确认形态）；Android 退化系统 Alert。
// 只在点了确认时回调；取消 / 点背景都不回调。删 bot / 删 Routine / 清空 Bot 数据这类不可撤销动作一律走它，别在屏里手搓确认卡。
import { ActionSheetIOS, Alert, Platform } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useResolvedTheme } from "../../../platform/theme/themeState";

export interface ConfirmDestructiveRequest {
  /** 说明句：做什么、连带删什么、能不能撤销。 */
  readonly message: string;
  /** 可选标题（iOS action sheet 的粗体首行，如「Reset your computer?」）；不给就只显示说明句。 */
  readonly title?: string;
  /** 红色确认键（动词 + 对象，如「Delete bot」）。 */
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
  /**
   * 可选的第二个破坏性选项（删 Bot 时「一起停止策略」，SIGLA-2190）：排在确认键之后、Cancel 之前，同样标红。系统 action sheet
   * 放不下勾选框，多一种做法就多一个选项。
   */
  readonly alternative?: { readonly label: string; readonly onPress: () => void };
}

export function useConfirmDestructive(): (request: ConfirmDestructiveRequest) => void {
  const { t } = useLingui();
  const theme = useResolvedTheme();
  const cancelLabel = t`Cancel`;
  return ({ message, title, confirmLabel, onConfirm, alternative }) => {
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
