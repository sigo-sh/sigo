// 组件 Gallery 单组件页（ADR-0185 决策 7，SIGLA-1592）：顶部一句用途与使用判据 + 页内 light / dark 切换 +
// 该组件 `*.gallery.tsx` 的变体网格。页内切主题走 `ThemeScope`（子树局部覆盖），不写全局偏好。
// 仅经 `UiGalleryRoutes` 的 testnet 动态 import 进包。文案是开发者 / 设计师工具，不走 i18n。
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";

import type { ResolvedTheme } from "../../../platform/theme/themePreference";
import { ThemeScope } from "../../../platform/theme/ThemeScope";
import { useResolvedTheme } from "../../../platform/theme/themeState";
import { Header, Screen, Segmented } from "../../../ui";
import { galleryEntryById, type GalleryEntry } from "../../../ui/gallery";

const THEME_OPTIONS: { value: ResolvedTheme; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

function isResolvedTheme(value: string): value is ResolvedTheme {
  return value === "light" || value === "dark";
}

function CaseGrid({ entry }: { entry: GalleryEntry }) {
  return (
    <View className="gap-4 p-4">
      {entry.story.cases.map(({ label, Demo }) => (
        <View key={label} className="gap-2" testID={`ui-gallery-case-${label}`}>
          <Text className="text-label text-muted-foreground">{label}</Text>
          <View className="rounded-md border border-hair bg-card p-3">
            <Demo />
          </View>
        </View>
      ))}
    </View>
  );
}

export function GalleryComponentScreen() {
  const { component } = useLocalSearchParams<{ component: string }>();
  const globalTheme = useResolvedTheme();
  // 局部档只活在本页：初值跟全局，切换不回写 store / 持久偏好。
  const [theme, setTheme] = useState<ResolvedTheme>(globalTheme);
  const entry = galleryEntryById(component);

  if (entry === undefined) {
    return (
      <Screen surface="plain">
        <Header title="Component gallery" />
        <Text className="p-4 text-body text-muted-foreground">No story for “{component}”.</Text>
      </Screen>
    );
  }

  return (
    <Screen surface="plain">
      <Header title={entry.title} />
      {/* 故事里的原生 sheet 仍属于这棵 React 树；外层不能先吞掉带键盘的子选择器点击。 */}
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="grow"
        testID="ui-gallery-component"
      >
        <View className="gap-3 px-4 pt-3">
          <Text className="text-label text-text-3">
            {entry.layer} · {entry.story.components.join(" · ")}
          </Text>
          <Text className="text-body text-foreground" testID="ui-gallery-summary">
            {entry.story.summary}
          </Text>
          <Segmented
            options={THEME_OPTIONS}
            value={theme}
            onChange={(value) => {
              if (isResolvedTheme(value)) setTheme(value);
            }}
            small
            testID="ui-gallery-theme"
          />
        </View>
        {/* 局部档铺满到底（含底部留白），不在页尾露出一截全局档底色。 */}
        <ThemeScope theme={theme} className="mt-3 flex-1 bg-background pb-10">
          <CaseGrid entry={entry} />
        </ThemeScope>
      </ScrollView>
    </Screen>
  );
}
