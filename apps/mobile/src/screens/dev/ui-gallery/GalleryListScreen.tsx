// 组件 Gallery 列表页（ADR-0185 决策 7，SIGLA-1592）：按五层分节列出全部故事，点进单组件页。
// 仅经 `UiGalleryRoutes` 的 testnet 动态 import 进包。文案是开发者 / 设计师工具，不走 i18n。
// 行数 = 组件数（定档、几十行量级、无数据源），按「不是列表的别换」走 `.map()`，不上 FlashList（ADR-0124）。
import { ScrollView, Text } from "react-native";
import { useRouter } from "expo-router";

import { Header, Screen, SettingsGroup, SettingsRow } from "../../../ui";
import { gallerySections } from "../../../ui/gallery";

export function GalleryListScreen() {
  const router = useRouter();
  return (
    <Screen surface="plain">
      <Header title="Component gallery" />
      <ScrollView contentContainerClassName="px-gutter pb-10" testID="ui-gallery-list">
        {gallerySections.map(({ layer, entries }) => (
          <SettingsGroup key={layer} title={layer}>
            {entries.length === 0 ? (
              <Text className="px-4 py-3 text-body text-muted-foreground">No stories yet</Text>
            ) : (
              entries.map((entry) => (
                <SettingsRow
                  key={entry.id}
                  label={entry.title}
                  sub={entry.story.summary}
                  chevron
                  testID={`ui-gallery-row-${entry.id}`}
                  onPress={() =>
                    router.push({
                      pathname: "/dev/ui/[component]",
                      params: { component: entry.id },
                    })
                  }
                />
              ))
            )}
          </SettingsGroup>
        ))}
      </ScrollView>
    </Screen>
  );
}
