import type { AccountProvider } from "@sigo/accounts/contract";
import * as AppleAuthentication from "expo-apple-authentication";
import { Platform, StyleSheet, Text, useColorScheme, View } from "react-native";

import { useThemeColors } from "../platform/theme/useThemeColors.ts";
import { Button, Callout, FormScrollView, Icon, RAD } from "../ui/index.ts";
import { isOfficial } from "./service-choice.ts";
import { ServiceSwitch } from "./service-switch.tsx";
import { WelcomeSamplePreview } from "./welcome-sample.tsx";

// IOSStateEmpty（欢迎与登录）：品牌、主副标题、两张明确标为示例的摘要卡，底部登录区。
// 登录方式仍由服务发现提供：官方的 iOS 用原生 Apple 面板，其余提供方并排；扫码与自建服务切换都在。

const PROVIDER_LABELS: Record<AccountProvider, string> = {
  github: "GitHub",
  google: "Google",
  apple: "Apple",
};

/**
 * Sign in with Apple 只在 iOS 上用原生授权面板提供（设计稿与审核指南 4.8）；Android 不显示。
 * 按 IOSStateEmpty 画板放在第一位，用系统按钮保证符合 Apple 的按钮规范。
 */
function AppleSignInButton({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  const scheme = useColorScheme();
  return (
    <View
      pointerEvents={disabled ? "none" : "auto"}
      style={disabled && styles.disabled}
      accessibilityState={{ disabled }}
    >
      <AppleAuthentication.AppleAuthenticationButton
        buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
        buttonStyle={
          scheme === "dark"
            ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
            : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
        }
        cornerRadius={26}
        style={styles.appleButton}
        onPress={onPress}
      />
    </View>
  );
}

/** 画板的品牌方块：前景色圆角方块里一道波形；纯装饰，不念给读屏。 */
function BrandMark() {
  const colors = useThemeColors();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.brandMark}
      className="items-center justify-center bg-fg"
    >
      <Icon name="pulse-outline" size={34} color={colors.surfaceCanvas} />
    </View>
  );
}

export function WelcomeScreen({
  service,
  providers,
  signingIn,
  signInFailed,
  accountDeleted,
  onSignIn,
  onChangeService,
  onScan,
}: {
  service: URL;
  providers: AccountProvider[];
  signingIn: AccountProvider | undefined;
  signInFailed: boolean;
  accountDeleted: boolean;
  onSignIn: (provider: AccountProvider) => void;
  onChangeService: (service: URL) => void;
  /** 「扫描电脑上的二维码」：IOSPair，扫桌面「添加手机」一步登录并连接。 */
  onScan: () => void;
}) {
  // 原生 Apple 登录只对官方服务开放：nonce 由 App 生成，交给别的服务的 identityToken 能被拿去
  // 官方服务重放（docs/self-host.md）。自建服务的 Apple 登录走浏览器流程，另行支持。
  const apple = Platform.OS === "ios" && providers.includes("apple") && isOfficial(service);
  const browserProviders = providers.filter((provider) => provider !== "apple");
  return (
    <FormScrollView
      className="flex-1 bg-surface-grouped"
      contentContainerClassName="grow justify-between gap-8 px-6 pb-2 pt-12"
    >
      <View>
        <View className="items-center gap-3.5 px-1">
          <BrandMark />
          <Text
            accessibilityRole="header"
            className="text-center text-display-sm font-bold text-fg"
          >
            Away from your computer,{"\n"}keep working
          </Text>
          <Text className="text-center text-body text-fg-muted">
            See which agent needs you and reply in its real terminal.
          </Text>
        </View>
        <View className="mt-7">
          <WelcomeSamplePreview />
        </View>
      </View>
      <View className="gap-2.5">
        {accountDeleted && <Callout tone="neutral">Account deleted.</Callout>}
        {apple && <AppleSignInButton disabled={!!signingIn} onPress={() => onSignIn("apple")} />}
        {browserProviders.length > 0 && (
          <View style={styles.providerRow}>
            {browserProviders.map((provider, index) => (
              <Button
                key={provider}
                size="large"
                style={styles.providerButton}
                variant={index === 0 && !apple ? "primary" : "secondary"}
                loading={signingIn === provider}
                disabled={!!signingIn}
                onPress={() => onSignIn(provider)}
              >
                {PROVIDER_LABELS[provider]}
              </Button>
            ))}
          </View>
        )}
        {!apple && browserProviders.length === 0 && (
          <Callout tone="destructive">
            This server does not have any sign-in methods enabled.
          </Callout>
        )}
        {signInFailed && (
          <Callout tone="destructive" alert testID="sign-in-failed">
            Sign-in did not complete. Please try again.
          </Callout>
        )}
        <Button
          full
          variant="link"
          leftIcon="qr-code-outline"
          onPress={onScan}
          testID="scan-computer-code"
        >
          Scan the QR code on your computer
        </Button>
        <ServiceSwitch service={service} onChange={onChangeService} />
      </View>
    </FormScrollView>
  );
}

const styles = StyleSheet.create({
  brandMark: { width: 60, height: 60, borderRadius: RAD.banner },
  appleButton: { height: 52, width: "100%" },
  disabled: { opacity: 0.5 },
  providerRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  providerButton: { flexGrow: 1, flexBasis: 120 },
});
