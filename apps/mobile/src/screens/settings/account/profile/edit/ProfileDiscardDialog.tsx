// 「放弃未保存改动？」确认层（SIGLA-1633 AC4）——覆盖在本屏之上，不新开路由：
// 返回时只有确有未保存改动才出现，放弃即执行被拦下的返回，继续编辑回到表单。
//
// a11y：用 RN 原生 `Modal`（与 `Hip3DeployerDisclaimer` 同一既有模式）而不是绝对定位 View——
// iOS 上它由系统单独 present 一个 window，读屏不会穿透到底层屏；Android 返回键走 `onRequestClose`
// 回到「继续编辑」。内容根再声明 `accessibilityViewIsModal` / `onAccessibilityEscape`（VoiceOver
// 双指擦除 = 继续编辑）。scrim 与可见按钮同一动作，故**不进读屏树**，避免重复聚焦。
// ⚠️ 本文件只做了语义与交互断言，尚未跑过 VoiceOver 实机。
import { Modal, Pressable, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Button, Card, IconHero } from "../../../../../ui";

interface ProfileDiscardDialogProps {
  /** 保存请求在途：此时只允许继续编辑，避免半途离开留下未决写入。 */
  readonly discardDisabled: boolean;
  readonly onKeepEditing: () => void;
  readonly onDiscard: () => void;
}

export function ProfileDiscardDialog({
  discardDisabled,
  onKeepEditing,
  onDiscard,
}: ProfileDiscardDialogProps) {
  const colors = useThemeColors();
  const { t } = useLingui();

  return (
    <Modal
      transparent
      animationType="fade"
      // Android 返回键：关掉确认层回到编辑，不替用户放弃。
      onRequestClose={onKeepEditing}
    >
      <View
        testID="profile-edit-discard-dialog"
        accessibilityViewIsModal
        onAccessibilityEscape={onKeepEditing}
        className="flex-1 justify-center px-6"
        style={{ backgroundColor: colors.scrim }}
      >
        {/* scrim：点空白处等于继续编辑；动作与可见按钮相同，故对读屏隐身以防重复命中。 */}
        <Pressable
          testID="profile-edit-discard-scrim"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no"
          onPress={onKeepEditing}
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
        />
        <Card pad="xl" radius="sheet">
          <View className="items-center pt-1">
            <IconHero icon="create-outline" tone="info" title={t`Discard changes?`}>
              {t`Your nickname and avatar changes haven’t been saved.`}
            </IconHero>
          </View>
          <View className="mt-5 flex-row gap-2.5">
            <Button
              testID="profile-edit-keep-editing"
              variant="secondary"
              size="large"
              full
              style={{ flex: 1 }}
              onPress={onKeepEditing}
            >
              {t`Keep editing`}
            </Button>
            <Button
              testID="profile-edit-discard-confirm"
              variant="destructive"
              size="large"
              full
              style={{ flex: 1 }}
              disabled={discardDisabled}
              onPress={onDiscard}
            >
              {t`Discard`}
            </Button>
          </View>
        </Card>
      </View>
    </Modal>
  );
}
