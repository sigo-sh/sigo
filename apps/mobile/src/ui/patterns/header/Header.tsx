// 自建原语 · 页头 = 原生导航栏的声明式配置件（SIGLA-1696 / ADR-0203 决策 3）：props 翻成 native-stack 的
// screen options 交给 expo-router `Stack.Screen`，栏本身（iOS 26+ 玻璃底板与视觉 44×44 玻璃圆按钮、安全区、
// 系统返回键与右滑返回）全部归系统，不再自绘。只在屏体顶部渲染 `sub` 行（tab / 搜索）。
// iOS 26+ 头透明（`HEADER_TRANSPARENT`，SIGLA-1698）：`Screen` 默认整屏让开栏高；声明 `underHeader` 的屏
// 内容从玻璃底板下滚过，此时 `sub` 行由本件按栏高让开。
//
// 🔒 只能放在 Stack 屏里（root Stack 的 push 屏 / tab 内 Stack 的根屏）；sheet 里用 SheetHeader。
// 返回 = 系统返回键（只留字形）：要拦截返回走 `usePreventRemove`（如 useUsernameLeaveGuard），不在这里接回调。
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Stack } from "expo-router";

import { FONT_FAMILY } from "../../../platform/theme/fontFamily";
import { iosMetrics } from "../../../platform/theme/shape.generated";
import { ThemeScope } from "../../../platform/theme/ThemeScope";
import {
  useResolvedTheme,
  useScreenSurface,
  useSurfaceLevel,
} from "../../../platform/theme/themeState";
import { typeRamp } from "../../../platform/theme/typeRamp.generated";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { ICON_SF_SYMBOLS, type IconName } from "../../foundation/iconName";
import { HEADER_TRANSPARENT, useHeaderOverlap } from "../../infra/screen/headerOverlap";
import { IconButton } from "../../primitives/icon-button/IconButton";

/** 原生栏图标按钮。iOS 26+ 走 UIBarButtonItem（系统符号尺寸，约 17pt）；旧系统退回 44 的 IconButton。 */
interface HeaderBarIcon {
  readonly name: IconName;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
}

interface HeaderProps {
  title?: string;
  /**
   * 自定义标题视图（UIKit `titleView`，SIGLA-1697）：替代文字标题，系统居中摆放、左右让给返回键与右槽。
   * 只放身份 / 选择器一类静态件（币对胶囊、头像名字）；随行情跳动的数字别放——每变一次就重配一次原生栏。
   * 给了它 `title` 仍作为返回菜单与读屏的屏名。
   */
  titleView?: ReactNode;
  /** 左槽（tab 根屏的身份 / 设置入口）；push 屏不给，左侧留给系统返回键。 */
  left?: ReactNode;
  /**
   * 左槽是否套 iOS 26 系统玻璃底，默认 true（栏按钮宿主 36，玻璃扩成视觉 44）。
   * 自带整块底板、不该再包一圈玻璃的件传 false：改走 custom 栏项 + `hidesSharedBackground`。
   * 旧系统 / Android 无此底，不受影响。
   */
  leftGlass?: boolean;
  right?: ReactNode;
  /**
   * 右侧文字栏按钮（Bot 详情的 Edit）。iOS 26+ 是系统 UIBarButtonItem（自带玻璃）；
   * 旧系统 / Android 是 44 高的文字按钮，不仿玻璃。压过 `right` 与 `rightIcons`。
   */
  rightLabel?: string;
  onRightLabelPress?: () => void;
  /**
   * 右侧图标栏按钮（图表收藏星）。iOS 26+ 是系统栏按钮：单颗自带玻璃圆，多颗 `sharesBackground`。
   * 字形跟系统栏符号（约 17pt），不按稿上画的 24 去放大。选中靠换字形（star.fill / star）。
   * 颜色跟系统栏的界面风格，不写 tintColor。
   * 旧系统 / Android 退回 `IconButton` size 44、tone strong。让位给 `rightLabel`，压过 `right`。
   */
  rightIcons?: readonly HeaderBarIcon[];
  /** 标题下方的附加内容（如搜索栏 / tab 行），在屏体顶部整行渲染。 */
  sub?: ReactNode;
  /** 是否显示底部分隔线，默认 true。 */
  border?: boolean;
  /**
   * 原生大标题（iOS，SIGLA-1721）：随滚动折叠成 inline 标题。所在 `Screen` 要开 `underHeader`，每个分支的主滚动容器
   * 都要配 `contentInsetAdjustmentBehavior="automatic"` 并包进 `ContentScrollAnchor`——不登记，导航栏跟踪不到滚动，
   * 大标题原地不动、与内容重叠。Android 无大标题，照常 inline。
   */
  large?: boolean;
  /**
   * 原生搜索栏（`UISearchController`，ADR-0248）：挂在这一屏的导航栏上。放在 `role="search"` 的 tab 根屏时，
   * iOS 26+ 由系统摆到底部贴键盘、选中 tab 即激活弹键盘、取消即回上一个 tab（HIG「button appearance」搜索 tab）。
   * 搜索框与键盘都是 UIKit 直接出，不等 JS；主滚动容器照 `large` 的要求配 automatic inset + `ContentScrollAnchor`。
   */
  search?: HeaderSearch;
}

interface HeaderSearch {
  readonly placeholder: string;
  readonly onChangeText: (text: string) => void;
  /** 挂载即聚焦弹键盘。只 Android 生效（无 search tab 角色的退化）；iOS 的激活归搜索 tab 的系统行为。 */
  readonly autoFocus?: boolean;
}

export function Header({
  title,
  titleView,
  left,
  leftGlass = true,
  right,
  rightLabel,
  onRightLabelPress,
  rightIcons,
  sub,
  border = true,
  large = false,
  search,
}: HeaderProps) {
  // 取所在屏型作用域的色（Screen 的 ThemeScope 在外层）：栏底色与屏体同色，grouped 屏是灰底。
  const colors = useThemeColors();
  const overlap = useHeaderOverlap();
  // 不透明头的栏底色与屏体同色（grouped 屏是灰底）；透明头不给底色，玻璃底板归系统。
  const barStyle = HEADER_TRANSPARENT ? undefined : { backgroundColor: colors.background };
  // 标题视图与左右槽由 native-stack 挂在 header 树里，不在 Screen 的 ThemeScope 之内：把所在屏的主题 / 屏型 /
  // 层级原样带过去，槽内件取色与屏体一致（grouped / chat 屏型、Gallery 局部主题）。
  const theme = useResolvedTheme();
  const surface = useScreenSurface();
  const level = useSurfaceLevel();
  const wrapScope = (node: ReactNode) => (
    // 横排：槽里常是并排的多颗按钮（片段），包装件默认纵排会把它们叠起来被栏裁掉
    <ThemeScope theme={theme} surface={surface} level={level} className="flex-row items-center">
      {node}
    </ThemeScope>
  );
  const scoped = (node: ReactNode) =>
    function HeaderSlot() {
      return wrapScope(node);
    };
  // 与 `HEADER_TRANSPARENT` 同一份模块级口径：iOS 26 判定发生在 import 时，测试用 resetModules 切换。
  const glass = HEADER_TRANSPARENT;
  const nativeRight = nativeRightItems({
    glass,
    rightLabel,
    onRightLabelPress,
    rightIcons,
  });
  const bareLeftItems =
    glass && !leftGlass && left !== undefined
      ? [{ type: "custom" as const, element: wrapScope(left), hidesSharedBackground: true }]
      : undefined;
  const fallbackRight = glass
    ? right
    : (fallbackRightNode({ rightLabel, onRightLabelPress, rightIcons }) ?? right);
  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          title: title ?? "",
          headerBackButtonDisplayMode: "minimal",
          // 给了 `left` 也保留系统返回键（native-stack 默认会被 headerLeft 顶掉）；栈根屏本就无返回键。
          headerBackVisible: true,
          // iOS 26+ 玻璃底板不画分隔线，分层交给 scroll edge effect。
          headerShadowVisible: border && !HEADER_TRANSPARENT,
          // iOS 26 栏按钮默认单色（label）；前景色与之同向，Android 返回箭头同色。
          headerTintColor: colors.foreground,
          headerTransparent: HEADER_TRANSPARENT,
          headerStyle: barStyle,
          headerLargeTitleEnabled: large,
          headerLargeTitleShadowVisible: false,
          headerLargeStyle: barStyle,
          headerLargeTitleStyle: {
            fontFamily: FONT_FAMILY.sans[800],
            fontSize: typeRamp.display.size,
            color: colors.foreground,
          },
          // 字体留 Sigla（ADR-0203 决策 1），字号取阶梯档（ADR-0186）。
          headerTitleStyle: {
            fontFamily: FONT_FAMILY.sans[700],
            fontSize: typeRamp.titleLg.size,
            color: colors.foreground,
          },
          headerTitle: titleView === undefined ? undefined : scoped(titleView),
          headerLeft: bareLeftItems === undefined && left !== undefined ? scoped(left) : undefined,
          unstable_headerLeftItems: bareLeftItems === undefined ? undefined : () => bareLeftItems,
          headerRight: fallbackRight === undefined ? undefined : scoped(fallbackRight),
          // 图标按钮的 label 留空：类型要求有 title，空串才不会在符号旁边再画一行字。
          unstable_headerRightItems: nativeRight === undefined ? undefined : () => nativeRight,
          headerSearchBarOptions: search === undefined ? undefined : searchBarOptions(search),
        }}
      />
      {/* 与迁移前同一版式：18px 页槽 + 底部 12 留白（调用方的 sub 内容按此量过负边距）；透明头下先让开栏高。 */}
      {sub !== undefined && sub !== null && (
        <View
          className="px-[18px] pb-3"
          style={overlap === 0 ? undefined : { paddingTop: overlap }}
        >
          {sub}
        </View>
      )}
    </>
  );
}

function searchBarOptions(search: HeaderSearch) {
  return {
    placeholder: search.placeholder,
    onChangeText: (event: { readonly nativeEvent: { readonly text: string } }) =>
      search.onChangeText(event.nativeEvent.text),
    // 市场代码大小写不敏感，首字母大写只会添乱
    autoCapitalize: "none" as const,
    // 结果就是这一屏的内容：不压暗、不随滚动藏起搜索栏
    obscureBackground: false,
    hideWhenScrolling: false,
    // 搜索激活时收起导航栏（系统默认，同 Telegram 搜索）：结果直接贴状态栏。SIGLA-2351 曾为保住左槽抽屉头像
    // 设成常驻；ADR-0286 §4 2026-11-19 修订后 Search 不放头像，回到系统默认
    hideNavigationBar: true,
    ...(search.autoFocus === true ? { autoFocus: true } : {}),
  };
}

function nativeRightItems({
  glass,
  rightLabel,
  onRightLabelPress,
  rightIcons,
}: {
  readonly glass: boolean;
  readonly rightLabel: string | undefined;
  readonly onRightLabelPress: (() => void) | undefined;
  readonly rightIcons: readonly HeaderBarIcon[] | undefined;
}) {
  if (!glass) return undefined;
  // 不写 tint / 字色。iOS 26 玻璃胶囊被显式颜色盖住后不再走系统 vibrancy，浅色栏上会洗成白底白字。
  // 胶囊跟栏的界面风格走，不跟 headerTintColor（Gallery 局部主题改 React 色时，栏底仍是 App 主题）。
  if (rightLabel !== undefined) {
    return [
      {
        type: "button" as const,
        label: rightLabel,
        labelStyle: {
          fontFamily: FONT_FAMILY.sans[600],
          fontSize: typeRamp.title.size,
          fontWeight: "600",
        },
        accessibilityLabel: rightLabel,
        onPress: onRightLabelPress ?? (() => undefined),
      },
    ];
  }
  if (rightIcons === undefined || rightIcons.length === 0) return undefined;
  const share = rightIcons.length > 1;
  return rightIcons.map((item) => ({
    type: "button" as const,
    label: "",
    accessibilityLabel: item.accessibilityLabel,
    icon: { type: "sfSymbol" as const, name: ICON_SF_SYMBOLS[item.name] },
    ...(share ? { sharesBackground: true } : {}),
    onPress: item.onPress,
  }));
}

function fallbackRightNode({
  rightLabel,
  onRightLabelPress,
  rightIcons,
}: {
  readonly rightLabel: string | undefined;
  readonly onRightLabelPress: (() => void) | undefined;
  readonly rightIcons: readonly HeaderBarIcon[] | undefined;
}): ReactNode {
  if (rightLabel !== undefined) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={rightLabel}
        onPress={onRightLabelPress}
        className="h-[44px] justify-center px-gutter"
      >
        <Text className="text-title font-semibold leading-[21px] text-foreground">
          {rightLabel}
        </Text>
      </Pressable>
    );
  }
  if (rightIcons === undefined || rightIcons.length === 0) return undefined;
  return (
    <>
      {rightIcons.map((item) => (
        <IconButton
          key={item.accessibilityLabel}
          name={item.name}
          size={iosMetrics["bar-button"]}
          tone="strong"
          accessibilityLabel={item.accessibilityLabel}
          onPress={item.onPress}
        />
      ))}
    </>
  );
}
