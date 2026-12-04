import type { ControlHolder } from "@sigo/terminals/contract";
import { Text, View } from "react-native";

import { useThemeColors } from "./platform/theme/useThemeColors.ts";
import { GlassBackdrop, Icon, RAD } from "./ui/index.ts";

/** 接手者在手机上的称呼：桌面工作台是「这台电脑」，未命名的设备是「另一台设备」。 */
export function holderLabel(holder: ControlHolder | undefined): string {
  if (holder?.kind === "computer") return "This computer";
  return holder?.name || "Another device";
}

/**
 * 别处输入提示（IOSStateLostControl）：本设备持有输入时被别的设备输入，说明是谁、画面按谁的尺寸排版；
 * 没发出去的内容留在输入框里，再发送即切回这台设备。10 秒或本机再发送后收起。
 */
export function TerminalOtherInput({ holder }: { holder: ControlHolder | undefined }) {
  const colors = useThemeColors();
  return (
    <View
      accessibilityRole="alert"
      testID="terminal-other-input"
      className="mx-3 my-1 flex-row items-start gap-3 overflow-hidden rounded-grouped px-4 py-banner-pad"
    >
      <GlassBackdrop shape={{ cornerRadius: RAD.grouped }} />
      <View className="h-9 w-9 items-center justify-center rounded-lg bg-fill-key">
        <Icon accessible={false} name="laptop-outline" size={18} color={colors.fg} />
      </View>
      <View className="flex-1 gap-0.5">
        <Text className="text-body font-semibold text-fg">
          {`${holderLabel(holder)} just typed in this terminal`}
        </Text>
        <Text className="text-label text-fg-muted">
          Layout now follows the other device&apos;s size. Unsent text stays in the input; sending
          switches back to this device.
        </Text>
      </View>
    </View>
  );
}
