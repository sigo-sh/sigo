// 网页来源卡片（SIGLA-1659）：域名加粗 + 标题 + 发布时间，点按用系统内置浏览器打开（地址栏常显）。
// 来源取自本条回答的网页类 tool 结果（`webSourceModel`），不读模型复述；不加载 favicon 等任何远程图片。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { WebSource } from "@sigla/bot";
import { formatDateTime } from "@sigla/shared-kernel";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Icon } from "../../../../ui";
import { openWebSource } from "./openWebSource";

export function BotSourceCard({ source, index }: { source: WebSource; index: number }) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const published =
    source.publishedAt === null
      ? null
      : formatDateTime(Date.parse(source.publishedAt), i18n.locale);

  return (
    <Pressable
      testID={`bot-source-${String(index)}`}
      accessibilityRole="link"
      accessibilityHint={t`Opens in the in-app browser`}
      onPress={() => openWebSource(source.url)}
      className="flex-row items-center gap-[10px] rounded-card bg-card px-[14px] py-[12px] active:opacity-60"
    >
      <Icon name="globe-outline" size={18} color={colors.text3} />
      <View className="flex-1 gap-0.5">
        <Text className="text-caption font-semibold text-foreground" numberOfLines={1}>
          {source.domain}
        </Text>
        {source.title !== null && (
          <Text className="text-label text-foreground" numberOfLines={2}>
            {source.title}
          </Text>
        )}
        {published !== null && (
          <Text className="text-caption text-muted-foreground" numberOfLines={1}>
            {published}
          </Text>
        )}
      </View>
      <Icon name="open-outline" size={16} color={colors.text3} />
    </Pressable>
  );
}
