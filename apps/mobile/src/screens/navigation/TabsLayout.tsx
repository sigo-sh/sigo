// 底部 tab 导航（issue 01；SIGLA-544 照设计稿定序，SIGLA-781 换成 `ui.jsx` `NAV_ITEMS` 终态）——
// Bot / Markets / Trade / Explore / Account（原 Portfolio，内部命名不改，只换显示文案）。
// SIGLA-1654（SIGLA-1623 裁决，推翻 SIGLA-544 决策 2）：Bot 取代 Home 成为第 1 格与默认落点，Home 整屏下线。
// SIGLA-1045：Explore 入底栏（稿 `NAV_ITEMS` 第 4 格，compass 图标），旧 `/earn` 合集页与 `/leaderboard`
// 占位 overlay 一并删除，Vault / Staking / Leaderboard 收进 Explore 的子 tab。
// ⚠️ Prediction 临时隐藏（见下面 `HIDDEN_TABS`），代码与屏一律保留。
// 各 tab 屏自管数据（消费 @sigla/perps / @sigla/prediction `.`門 headless）；屏逻辑在 src/screens，路由文件薄 wrapper。
//
// SIGLA-942 / ADR-0157：容器换成 expo-router 的 NativeTabs——iOS 渲染为 `UITabBarController`（iOS 26
// Liquid Glass 浮岛）、Android 渲染为 Material 3 底栏，bar 的长相整体交还系统（取代此前的
// headless Tabs + 自绘 bar）。选中态交给系统 pill / indicator。
// SIGLA-1692（ADR-0203 决策 8）：iOS 图标换 SF Symbols 实心款（HIG：tab bar 用 fill 变体），Android 保留品牌字形 drawable。
// SIGLA-2081（2026-11-07 导航简化）：底栏收成 Bot / Trade / Account + 搜索钮。Markets 并进统一搜索（旧深链改落 `/search`），
// Explore 只去入口、改成 root Stack 的 push 页；SIG-159 起 Explore 解散为 `/earn` 与 `/leaderboard` 两个一级路由。
// ADR-0248：搜索钮从「disabled 占格 + push 搜索页」改成原生搜索 tab，点下即由系统弹出搜索栏与键盘。
import { Platform } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { NativeTabs } from "expo-router/native-tabs";
import type { SFSymbols4_2 } from "sf-symbols-typescript";

import { useChatsBadge } from "../../platform/conversation/chatsBadge";
import { closeDrawer } from "../../platform/navigation/drawer/drawerController";
import {
  TabScrollToTopProvider,
  useTabScrollToTop,
  type TabName,
} from "../../platform/navigation/tabScrollToTop";
import { TradePositionsScrollIntentProvider } from "../../platform/navigation/tradePositionsScrollIntent";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import { GlobalDrawer } from "./drawer/GlobalDrawer";

/**
 * 目的地格的静态部分：顺序即屏上从左到右的顺序——**Chats、Trade、Account，搜索钮在末格**（ADR-0286 §1）。
 * 文案不在这里——`t` 宏必须在组件内调用才会被 lingui 抽取，且要随 locale 切换重算，故按 `name` 在下面的
 * `titles` 里取。
 *
 * `name` 与回顶信号的槽名是同一套字面量（SIGLA-605），`satisfies` 让两边对不上时 tsc 当场报错。
 * iOS 图标 = `sf`（SF Symbols 4.2 内，iOS 16.4 起可用；选中 / 未选中同一个实心符号，区分交给系统 tint 与选中 pill）。
 * Android 图标资源按 `name` 命名（`scripts/gen-tab-icons.mjs` 生成、`plugins/withTabIcons.js` 在 prebuild 时拷进
 * 原生工程）：drawable 只准下划线 `tab_<name>[_selected]`。
 */
const NAV_ITEMS = [
  // 第一格是会话列表（Bot 线程 / 私信 / 群聊同一个列表，SIGLA-2135）。图标仍取 sparkles——判官是 SIGLA-2349
  // 钉的设计稿 `design/project/MobileTabBar.dc.html`（Chats 格 = 原 Bot 格，只换标签），本票不动图标。
  { name: "bot", testID: "tab-bot", sf: "sparkles" },
  // 交易 = 兑换：SF 没有 K 线蜡烛，取双向箭头
  { name: "trade", testID: "tab-trade", sf: "arrow.left.arrow.right.circle.fill" },
  { name: "prediction", testID: "tab-prediction", sf: "chart.pie.fill" },
  // 显示文案是 Account（SIGLA-781），图标随文案取人像
  { name: "portfolio", testID: "tab-portfolio", sf: "person.crop.circle.fill" },
] as const satisfies readonly { name: TabName; testID: string; sf: SFSymbols4_2 }[];

type NavItemName = (typeof NAV_ITEMS)[number]["name"];

/**
 * 临时隐藏的 tab：屏 / 路由 / 图标 / 文案**全部保留**，只是这一格不显示——想恢复把名字从这里删掉即可。
 * 走原生 `hidden`：隐藏的 tab 任何方式都导航不到（`router.push("/prediction")` 静默无反应），与迁移前
 * 「不渲染 trigger ⇒ 路由一起停」等价。详情页 `/prediction/[slug]` 住在 root Stack、不受影响。
 * 🔴 **只准是常量**（ADR-0157 Addendum 决策 6）：运行时改变 trigger 集合会让整棵 tab 树重挂（4 屏全部
 * unmount 再 mount，丢滚动与输入态），不得接到 feature flag / 登录态这类运行时值上。
 */
const HIDDEN_TABS: readonly NavItemName[] = ["prediction"];

/**
 * 冷启动默认落点（ADR-0286 §1）：Chats。root 入口 `/` 的 redirect 与底栏顺序共用这一处——
 * 改底栏顺序时这里必须跟着改，`TabsLayout.test.tsx` 断言「默认 tab = 第一格可见 tab」盯着这条关系。
 */
export const DEFAULT_TAB: NavItemName = "bot";

const TAB_NAMES: ReadonlySet<string> = new Set(NAV_ITEMS.map((item) => item.name));

function isTabName(name: string): name is NavItemName {
  return TAB_NAMES.has(name);
}

/**
 * 搜索 tab（SIGLA-2081；ADR-0248 起是真 tab）：iOS 26.1+ 走 `role="search"`（`UISearchTab`，系统把它摆成底栏右侧
 * 独立的玻璃圆钮）。选中即激活屏导航栏上的原生搜索栏并弹键盘（`automaticallyActivatesSearch`），取消搜索即回到
 * 上一个 tab——两件都是系统行为，本仓不接线（HIG「button appearance」搜索 tab）。Android 无 search 角色，
 * 退化为底栏末格的「Search」项。
 */
const SEARCH_TRIGGER = { name: "search", testID: "tab-search" } as const;

export function TabsLayout() {
  return (
    // 回顶信号的注册表（SIGLA-605）+ 跳 Trade 定位持仓面板的信号（SIGLA-786）：tab 容器与各
    // tab 屏都在这层之下，两个信号才有共同的落点。
    // 全局抽屉包住 NativeTabs（ADR-0286 §5）：主屏连同玻璃 tab bar 一起平移；二级页是 root-Stack 覆盖层，盖住抽屉。
    <TabScrollToTopProvider>
      <TradePositionsScrollIntentProvider>
        <GlobalDrawer>
          <BottomTabs />
        </GlobalDrawer>
      </TradePositionsScrollIntentProvider>
    </TabScrollToTopProvider>
  );
}

function BottomTabs() {
  const { t } = useLingui();
  const colors = useThemeColors();
  const scrollToTop = useTabScrollToTop();
  // Chats 未读角标（SIGLA-2143）：与 App 图标角标同一个数（`useChatsBadgeSync` 发布）。
  const chatsBadge = useChatsBadge();
  const titles: Record<NavItemName, string> = {
    // SIGLA-2135：Bot 线程与私信同一个会话列表，tab 改名 Chats。
    bot: t({ message: "Chats", context: "bottom-navigation" }),
    trade: t`Trade`,
    prediction: t({ message: "Prediction", context: "bottom-navigation" }),
    // 内部 tab name 仍是 "portfolio"（路由 / 屏文件 / TabName 字面量不改，SIGLA-781），
    // 只换这一格的显示文案。
    portfolio: t({ message: "Account", context: "bottom-navigation" }),
  };

  return (
    <NativeTabs
      // 选中色取 accent（ADR-0118 后是中性色），选中与未选中的区分交给系统（iOS 26 选中 pill、
      // Android indicator）；未选中色不设，让玻璃按背后内容自己适配明暗（ADR-0157 Addendum 决策 5）。
      tintColor={colors.primary}
      indicatorColor={colors.primaryDim}
      // 只给 Android 实心底：iOS 上设了会盖掉 Liquid Glass。
      backgroundColor={Platform.OS === "android" ? colors.background : undefined}
      // 交易 App 在各 tab 间高频切换，缩成小胶囊后每次切换多一击（ADR-0157 §3）。
      // iOS 27 复核（SIGLA-1691 评论）：维持 never；不设 prominent tab（几格是并列目的地）。
      // 搜索 tab 自 SIGLA-2081 加入（Markets tab 并进统一搜索后，不再与之重叠）。
      minimizeBehavior="never"
      // iOS 18 滚到内容边缘时 bar 会变透明（内容压在透明 bar 下）；开着 ⇒ 实测 bar 恒不透明。iOS 26 下无可见差异。
      disableTransparentOnScrollEdge
      /*
        二次点击已激活的 tab ⇒ 回到内容顶部（SIGLA-605，iOS HIG 标准预期）。系统回顶只认
        `subviews[0]` 链上的 ScrollView，本仓 tab 屏的主滚动容器都不在链上（SIGLA-941 实测三屏全不生效），
        故注册表保留、触发口接到 `tabPress`（ADR-0157 Addendum 决策 2）。
        `tabPress` 在 `JUMP_TO` 之前发出 ⇒ 此刻 `navigation.isFocused()` 为真 = 按下的就是当前 tab。
        `navigation` 是 React Navigation `screenListeners` 回调的公开参数（`useNavigationBuilder` 恒传），
        expo-router 的类型只声明了 `route`，故这里收成可选、缺席即不回顶。
      */
      screenListeners={({
        route,
        navigation,
      }: {
        route: { name: string };
        navigation?: { isFocused: () => boolean };
      }) => ({
        tabPress: () => {
          if (navigation?.isFocused() === true && isTabName(route.name)) scrollToTop(route.name);
        },
        // 换到某个 tab 即关抽屉（ADR-0286 §6 第 3 条）。抽屉开着时 tab bar 被遮罩盖住、点不到，
        // 所以走到这里的只有程序化切换（深链、点通知）；从覆盖层返回时也会触发，抽屉本就是关的，无事发生。
        focus: () => {
          closeDrawer();
        },
      })}
    >
      {NAV_ITEMS.map((item) => (
        <NativeTabs.Trigger
          key={item.name}
          name={item.name}
          hidden={HIDDEN_TABS.includes(item.name)}
          // iOS 26.5 / 18.6 实测进 a11y 树（`UITabBarItem.accessibilityIdentifier`），Maestro / agent-device 的
          // `id: tab-*` 照常可用（SIGLA-941 spike 的「不进树」未复现）。Android 不透出，只有 content-desc = 标签文案。
          testID={item.testID}
          // 系统自动 inset 与系统回顶都只认 `subviews[0]` 链上的 ScrollView，赌不准哪屏恰好在链上 ⇒
          // 统一关掉：留白由 `TabBarSpacer` 取 `insets.bottom`（tab 内已含 bar 高）自补，回顶走上面的 `tabPress`。
          disableAutomaticContentInsets
          disableScrollToTop
        >
          <NativeTabs.Trigger.Icon
            sf={item.sf}
            drawable={{ default: `tab_${item.name}`, selected: `tab_${item.name}_selected` }}
          />
          <NativeTabs.Trigger.Label>{titles[item.name]}</NativeTabs.Trigger.Label>
          {/* 只在有未读时渲染：iOS 26.5 实测 Badge 元素在就画（`hidden` 挡不住「0」，空 children 画成红点，SIGLA-2143）。 */}
          {item.name === "bot" && chatsBadge > 0 ? (
            <NativeTabs.Trigger.Badge>
              {chatsBadge > 99 ? "99+" : String(chatsBadge)}
            </NativeTabs.Trigger.Badge>
          ) : null}
        </NativeTabs.Trigger>
      ))}
      <NativeTabs.Trigger
        name={SEARCH_TRIGGER.name}
        testID={SEARCH_TRIGGER.testID}
        role="search"
        // 不开 `disableAutomaticSearchActivation`：选中即弹键盘正是要的行为，且 iOS 27 上开了会取消搜索钮的独立摆放。
        // 不关自动 inset：搜索屏的列表要让开系统摆的搜索栏与键盘，交给 automatic inset（见 MarketSearch）。
      >
        <NativeTabs.Trigger.Icon
          sf="magnifyingglass"
          drawable={{ default: "tab_search", selected: "tab_search_selected" }}
        />
        {/* iOS 的 search 角色用系统标题（随系统语言）；这里的文案给 Android 底栏与读屏。 */}
        <NativeTabs.Trigger.Label>
          {t({ message: "Search", context: "bottom-navigation" })}
        </NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
