// 会话明确失效后，需要用户会话的入口（Bot / 通知 / 资料）顶上的一行提示（SIGLA-2066，ADR-0249）：
// 说清为什么要再签一次，点这一行才走登录——不主动弹窗、不自动发起签名。
import { Pressable, Text } from "react-native";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import type { SignedOutNotice } from "../../../platform/user-session/useUserSession";
import { Icon } from "../../../ui";

const NOTICE_COPY: Record<SignedOutNotice, MessageDescriptor> = {
  expired: msg`Sign-in expired. Tap to sign in again.`,
  compromised: msg`Signed out to keep your account safe. Please sign in again.`,
};

export function SessionSignedOutNotice({
  reason,
  onSignIn,
  testID,
  className,
}: {
  readonly reason: SignedOutNotice | null;
  readonly onSignIn: () => void;
  readonly testID: string;
  /** 只收布局类（外边距 / 宽度）。 */
  readonly className?: string;
}) {
  const { i18n } = useLingui();
  const colors = useThemeColors();
  if (reason === null) return null;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onSignIn}
      className={`flex-row items-center gap-3 rounded-card bg-warning/15 px-3.5 py-3 ${className ?? ""}`}
    >
      <Icon name="alert-circle" size={18} color={colors.warning} />
      <Text className="min-w-0 flex-1 text-label font-semibold text-foreground">
        {i18n._(NOTICE_COPY[reason])}
      </Text>
      <Icon name="chevron-forward" size={16} color={colors.text3} />
    </Pressable>
  );
}
