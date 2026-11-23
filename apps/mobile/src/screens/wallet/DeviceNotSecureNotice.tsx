// 设备安全门不过时的引导面（SIGLA-1483，SIGLA-1485 起新建与导入共用）：无锁屏密码 ⇒ 引导去系统设置；无硬件级保护 ⇒ 改用其他方式。
import { Linking, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { BottomActionBar, Button } from "../../ui";

/** 设备安全门不过：引导先设锁屏密码（iOS 不开放直达「面容 ID 与密码」的公开链接，只能开设置首页）。 */
export function DeviceNotSecureNotice({
  reason,
  onRetry,
}: {
  readonly reason: "deviceNotSecure" | "securityLevelRefused";
  readonly onRetry: () => void;
}) {
  const { t } = useLingui();
  const passcode = reason === "deviceNotSecure";
  return (
    <>
      <View testID="create-wallet-device-not-secure" className="flex-1 gap-3 p-gutter">
        <Text accessibilityRole="header" className="text-title font-bold text-foreground">
          {passcode ? t`Set a screen lock first` : t`This device can’t protect a wallet`}
        </Text>
        <Text className="font-normal text-body leading-5 text-muted-foreground">
          {passcode
            ? t`Sigla only creates wallets on devices with a passcode, so no one who picks up your phone can use your wallet. Turn on a passcode in Settings, then come back and try again.`
            : t`This device has no hardware-backed key storage, so Sigla can’t create a wallet on it. Use social login or connect an external wallet instead.`}
        </Text>
      </View>
      <BottomActionBar variant="stack">
        {passcode && (
          <Button
            testID="create-wallet-open-settings"
            variant="primary"
            size="large"
            full
            onPress={() => void Linking.openSettings()}
          >
            {t`Open Settings`}
          </Button>
        )}
        <Button
          testID="create-wallet-retry"
          variant="secondary"
          size="large"
          full
          onPress={onRetry}
        >
          {t`Try again`}
        </Button>
      </BottomActionBar>
    </>
  );
}
