import { DarkTheme, DefaultTheme, ThemeProvider, usePathname, useRouter } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { useEffect } from "react";
import { Platform } from "react-native";

import { useResolvedTheme } from "../../../../platform/theme/themeState.ts";
import { useThemeColors } from "../../../../platform/theme/useThemeColors.ts";
import { useHomeTabContext } from "../homeTabContext.ts";
import { badgeText, tabAccessibilityLabel } from "../tabBarProps.ts";

// 框架路由入口必须默认导出；业务状态和内容由 HomeTabs 提供。
export default function HomeTabLayout() {
  const { items, selected, onSelect, hidden } = useHomeTabContext();
  const colors = useThemeColors();
  const theme = useResolvedTheme();
  const router = useRouter();
  const pathname = usePathname();

  // 推送、终端返回与「在 Spaces 中查看」从外壳选择标签时，同步原生导航。
  useEffect(() => {
    const target = selected === "spaces" ? "/spaces" : "/";
    if (pathname !== target) router.navigate(target);
  }, [selected, pathname, router]);

  return (
    <ThemeProvider value={theme === "dark" ? DarkTheme : DefaultTheme}>
      <NativeTabs
        tintColor={colors.fg}
        {...(Platform.OS === "android" && {
          backgroundColor: colors.surfaceCanvas,
          indicatorColor: colors.fillRegular,
        })}
        hidden={hidden ?? false}
        minimizeBehavior="never"
        disableTransparentOnScrollEdge
        backBehavior="none"
      >
        {items.map((item) => (
          <NativeTabs.Trigger
            key={item.key}
            name={item.key === "inbox" ? "index" : "spaces"}
            testID={`tab-${item.key}`}
            accessibilityLabel={tabAccessibilityLabel(item)}
            disableAutomaticContentInsets={Platform.OS === "ios"}
            disablePopToTop
            disableScrollToTop
            listeners={{ tabPress: () => onSelect(item.key) }}
          >
            <NativeTabs.Trigger.Icon {...item.icon} />
            <NativeTabs.Trigger.Label>{item.label}</NativeTabs.Trigger.Label>
            {(item.badge ?? 0) > 0 && (
              <NativeTabs.Trigger.Badge>{badgeText(item.badge ?? 0)}</NativeTabs.Trigger.Badge>
            )}
          </NativeTabs.Trigger>
        ))}
      </NativeTabs>
    </ThemeProvider>
  );
}
