// 群设置里的系统确认框（稿 `alertdialog`：标题 + 说明 + Cancel / 确认，居中系统 alert）。
// 解散要输入群名：iOS 走系统 `Alert.prompt`（稿上 alert 内的输入框），Android 无 prompt 退化为普通确认。
import { Alert, Platform } from "react-native";
import { useLingui } from "@lingui/react/macro";

export interface GroupAlertRequest {
  readonly title: string;
  readonly body: string;
  readonly confirmLabel: string;
  /** 红字确认（离开 / 解散 / 删除 / 转让）；否则系统默认蓝。 */
  readonly destructive?: boolean;
  readonly onConfirm: () => void;
}

export function useGroupAlert() {
  const { t } = useLingui();
  const cancel = t`Cancel`;
  return {
    confirm: ({ title, body, confirmLabel, destructive = false, onConfirm }: GroupAlertRequest) =>
      Alert.alert(title, body, [
        { text: cancel, style: "cancel" },
        { text: confirmLabel, style: destructive ? "destructive" : "default", onPress: onConfirm },
      ]),
    /** 输入确认：`onSubmit` 拿到输入文本（Android 退化时为 null，表示未输入、直接确认）。 */
    prompt: ({
      title,
      body,
      confirmLabel,
      onSubmit,
    }: Omit<GroupAlertRequest, "onConfirm" | "destructive"> & {
      readonly onSubmit: (text: string | null) => void;
    }) => {
      if (Platform.OS === "ios") {
        Alert.prompt(
          title,
          body,
          [
            { text: cancel, style: "cancel" },
            {
              text: confirmLabel,
              style: "destructive",
              onPress: (text?: string) => onSubmit(text ?? ""),
            },
          ],
          "plain-text",
        );
        return;
      }
      Alert.alert(title, body, [
        { text: cancel, style: "cancel" },
        { text: confirmLabel, style: "destructive", onPress: () => onSubmit(null) },
      ]);
    },
  };
}
