// 外链中转页（ADR-0252 §7，SIGLA-2146）：先看清真实域名，再从显式按钮离开 Sigla。
// 域名用 URL.host（punycode 原样），不做「看起来更友好」的解码，避免同形字骗过一眼。
import { Linking, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { dmLinkHostOf } from "@sigla/social/shell";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Button, Header, Icon, Screen, StatePanel } from "../../ui";

export function ExternalLinkScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const params = useLocalSearchParams<{ url?: string | string[] }>();
  const url = typeof params.url === "string" ? params.url : "";
  const host = dmLinkHostOf(url);

  if (host === null)
    return (
      <Screen surface="plain">
        <Header title={t`Leaving Sigla`} />
        <StatePanel
          testID="external-link-invalid"
          message={t`This link couldn’t be opened.`}
          fill
          retryLabel={t`Go back`}
          onRetry={() => router.back()}
        />
      </Screen>
    );

  return (
    <Screen surface="plain">
      <Header title={t`Leaving Sigla`} />
      <View testID="external-link-page" className="flex-1 justify-center gap-4 px-gutter">
        <View className="border-hair bg-fill-2 rounded-card gap-3 border p-5">
          <View className="flex-row items-center gap-2">
            <Icon name="shield-checkmark-outline" size={20} color={colors.warning} />
            <Text className="text-title font-semibold text-foreground">
              {t`You’re leaving Sigla`}
            </Text>
          </View>
          <Text className="text-body text-muted-foreground">{t`This link opens`}</Text>
          <Text testID="external-link-host" className="text-title font-semibold text-foreground">
            {host}
          </Text>
          <Text testID="external-link-url" className="text-caption text-muted-foreground">
            {url}
          </Text>
          <Text className="text-caption text-warning">
            {t`Never enter your recovery phrase or private key on a site you reached from a message.`}
          </Text>
          <View className="mt-1 flex-row flex-wrap gap-2">
            <Button
              testID="external-link-open"
              variant="primary"
              size="small"
              onPress={() => void Linking.openURL(url)}
            >
              {t`Open link`}
            </Button>
            <Button
              testID="external-link-back"
              variant="secondary"
              size="small"
              onPress={() => router.back()}
            >
              {t`Go back`}
            </Button>
          </View>
        </View>
      </View>
    </Screen>
  );
}
