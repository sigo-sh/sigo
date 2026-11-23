// 根布局（expo-router）——对称 apps/web 薄壳：装 providers + 顶层 Stack 导航（issue 01/04/05）。
// 业务/数据不在这里，落各屏（消费 @sigla/<ctx> headless `.`門，ADR-0033/0034）。
import "../../global.css"; // NativeWind v4：Tailwind v3 工具类编译入口（须先于组件树，ADR-0037）

import { useEffect } from "react";
import { View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { Stack } from "expo-router";
import { DarkTheme, DefaultTheme, ThemeProvider } from "expo-router/react-navigation";

import { bindFundsDeviceStorage } from "@sigla/funds";
import { bindLeaderboardPreferenceStorage } from "@sigla/leaderboard";
import {
  configureMarketSelectorPreferencesStorage,
  configureRecentMarketsStorage,
} from "@sigla/market-selector";
import { bindFundingComparisonPreferenceStorage } from "@sigla/perps";
import { predictionApiLocale } from "@sigla/prediction/shell";
import { numberFormatConfig } from "@sigla/shared-kernel";
import { bindStakingPreferenceStorage } from "@sigla/staking";
import {
  configureTradeSettingsStorage,
  startNumberFormatBridge,
  startTransactionExpiryBridge,
  useColorPreference,
  useNumberFormat,
  useUpTone,
} from "@sigla/trade-settings";
import { bindVaultsPreferenceStorage } from "@sigla/vaults";

import { configureApiBaseUrl } from "../platform/api/siglaOrigins";
import { AppLockGate } from "../platform/app-lock/AppLockGate";
import { startAppLockRuntime } from "../platform/app-lock/appLockRuntime";
import { assetLogoManifestQueryOptions } from "../platform/asset-branding/useAssetLogo";
import { LocalAccountTree } from "../platform/auth/LocalAccountTree";
import { ForcedUpgradeGate } from "../platform/client-version/ForcedUpgradeGate";
import { MobileFavoritesProvider } from "../platform/favorites/MobileFavoritesProvider";
import { FeedbackToaster } from "../platform/feedback/FeedbackToaster";
import { mobileFundsDeviceStorage } from "../platform/funds/mobileFundsDeviceStorage";
import { useMobileLocaleStore } from "../platform/i18n/localeStore";
import { ActiveMarketReconciler } from "../platform/market-picker/ActiveMarketReconciler";
import { installNotificationHandler } from "../platform/notifications/nativeNotifications";
import { NotificationRuntime } from "../platform/notifications/NotificationRuntime";
import { mobilePreferenceStorage } from "../platform/preferences/prefetchedKvPreferenceStorage";
import { mobileQueryClient } from "../platform/query/mobileQueryClient";
import { configureQueryAppFocus } from "../platform/query/queryAppFocus";
import { configureQueryOnlineStatus } from "../platform/query/queryOnlineStatus";
import { mobileQueryPersistOptions } from "../platform/query/queryPersistence";
import { DmShareRouteSync } from "../platform/social/DmShareRouteSync";
import { markStartup } from "../platform/startup/startupTrace";
import { themePalettes, type ThemePalette } from "../platform/theme/palette";
import type { ResolvedTheme } from "../platform/theme/themePreference";
import { startMobileThemeRuntime } from "../platform/theme/themeRuntime";
import { useResolvedTheme } from "../platform/theme/themeState";
import { themeVarStyles } from "../platform/theme/themeVarStyles";
import { useThemeColors } from "../platform/theme/useThemeColors";
import { mobileTradeSettingsStorage } from "../platform/trade-settings/mobileTradeSettingsStorage";
import { startOrderPanelPreferencesAdapter } from "../platform/trade-settings/orderPanelPreferencesAdapter";
import { TradingWriteIntentProvider } from "../platform/trading-write-intent/TradingWriteIntentProvider";
import { UserProfileCacheSync } from "../platform/users/UserProfileCacheSync";
import { UserSessionBridge } from "../platform/users/UserSessionBridge";
import { BotThreadLifecycle } from "../screens/bot/BotThreadLifecycle";
import { EnableTradingSheet } from "../screens/settings/account/EnableTradingSheet";
import { SetupWalletSheet } from "../screens/settings/account/setup/SetupWalletSheet";
import { MobileChaseRuntime } from "../screens/trade/chase/MobileChaseRuntime";
import { isOutcomeDetailRoute } from "../screens/trade/market-redirect/marketRouteTarget";
import { PUSH_HEADER_BASE_OPTIONS } from "../ui";
import { DeferredRuntimes } from "./DeferredRuntimes";
import { MobileBootstrapProvider } from "./MobileBootstrapProvider";
import { MobileShellProviders } from "./MobileShellProviders";
import { platformRuntime } from "./platformRuntime";

// 根边界（SIGLA-713 三层之①）：`app/_layout.tsx` 的薄路由铁律要求真身住这里再 re-export；
// 视觉本体落 `src/platform/errors/`（该目录是边界组件的统一落点）。
export { RootErrorFallback as ErrorBoundary } from "../platform/errors/RootErrorFallback";

// 深链冷启直达任一 push overlay 时，根 Stack 垫上 `(tabs)` 做栈底（SIGLA-1220）：expo-router 读这个
// 模块导出后把它插在深链目标屏之下，Header Back / 侧滑 / Android 返回键统一有路可回，不必逐屏补
// `canGoBack` 兜底。必须经 `app/_layout.tsx` re-export 才生效——expo-router 只从路由文件模块读取。
// https://docs.expo.dev/router/advanced/router-settings/
export const unstable_settings = {
  initialRouteName: "(tabs)",
} as const;

// 第一方 API 面（`/api/*`）的 origin 注入（ADR-0083 D8）：mobile 天生跨源，须早于任何消费方
// 发第一个请求，故落在根布局模块顶层——这里是本壳的 bootstrap。
configureApiBaseUrl();
installNotificationHandler();
void configureTradeSettingsStorage(mobileTradeSettingsStorage);
// Transaction Delay Protection 开关 → kernel `transactionExpiry`（SIGLA-1022）；异步 hydration 落地后经订阅跟上持久值。
startTransactionExpiryBridge(platformRuntime.transactionExpiry);
// 数字格式偏好 → kernel 展示门面（SIGLA-1084，ADR-0168）；异步 hydration 落地后经订阅跟上持久值，
// 且 MobileBootstrapProvider 等 hydration 才放行导航树，首渲即按用户档位出数。
startNumberFormatBridge((format) => numberFormatConfig.set(format));
// 下单偏好进出 ticket 草稿的唯一通道（SIGLA-968）；hydration 落地后经订阅恢复持久值。
startOrderPanelPreferencesAdapter();
void configureMarketSelectorPreferencesStorage(mobileTradeSettingsStorage);
// 统一搜索的「最近」市场（SIGLA-2080）：与选择器偏好同一个 storage 端口。
void configureRecentMarketsStorage(mobileTradeSettingsStorage);
// 进行中的 Deposit Flow 从设备存储恢复（ADR-0155）：杀进程重开后充值屏仍见进度、账本检测续上。
void bindFundsDeviceStorage(mobileFundsDeviceStorage);
// Vault 范围 / 排序 / 筛选偏好：统一 kv 底座异步预取进内存，重启后保持。
bindVaultsPreferenceStorage(mobilePreferenceStorage);
// Leaderboard 排序偏好（SIGLA-1056）：同一份 kv 预取底座，重启后保持。
bindLeaderboardPreferenceStorage(mobilePreferenceStorage);
// Staking 三张表排序偏好（SIGLA-1323）：同一份 kv 预取底座，重启后保持。
bindStakingPreferenceStorage(mobilePreferenceStorage);
// Funding Comparison 周期 / 排序偏好（SIGLA-1392）：同一份 kv 预取底座，重启后保持。
bindFundingComparisonPreferenceStorage(mobilePreferenceStorage);
// 主题 runtime（SIGLA-520）：订阅 OS appearance + 读回持久偏好。与上面几行同为 bootstrap，
// 越早起跑，hydration 门（MobileBootstrapProvider）等待的时间越短。
void startMobileThemeRuntime();
// App 锁 / 隐私遮罩（SIGLA-1494）：AppState 订阅与本机偏好读回越早越好——读回之前遮罩一律盖着。
startAppLockRuntime();
// Prediction 的 BFF URL 必须携带 locale（边缘缓存按语言分键，ADR-0083）——与 web `AppRoot` 同一条接线：
// bootstrap 先播一次当前值，之后跟随 locale store。放模块级而非组件内：`predictionApiLocale.get()`
// 是 React Query 的 queryKey 输入，必须早于第一个 prediction hook 求值。
predictionApiLocale.set(useMobileLocaleStore.getState().locale);
useMobileLocaleStore.subscribe((state) => predictionApiLocale.set(state.locale));
// HL 读 hook 走 React Query → 根部必须包 QueryClientProvider（集成配方 §4）。
// 单例与 `defaultOptions`（SIGLA-714）在 `platform/query/mobileQueryClient.ts`：树外的钱包清理
// 也要按钱包清本人资料缓存，故不能再把 client 藏在模块内。
const queryClient = mobileQueryClient;
// RN 没有浏览器的 focus 事件，React Query 的 focus 信号必须手接 AppState，否则回前台不重取
// （SIGLA-622）。须早于第一个 hook 订阅：哪些读不吃这个信号也在这一步声明。
configureQueryAppFocus(queryClient);
// 同理 RN 也没有浏览器的 online/offline 事件：不接 netinfo 时 `onlineManager` 恒为 online，
// 上面那份 `networkMode: "online"` 就是空壳（SIGLA-714）。同样须早于第一个 hook 订阅。
configureQueryOnlineStatus(queryClient);

// 品牌图 manifest 与首屏业务数据并行，避免可见币对挂载后才开始第一段网络请求。
// ⚠️ 这一发**不吃** `PersistQueryClientProvider` 的 `isRestoring` 门（命令式 prefetch 不在树内），
// 故它与缓存恢复是并发的。无害：React Query 的 `hydrate` 只在落盘那份**更新**时才覆盖现有条目，
// 恢复不会把刚取回的新 manifest 换成旧的；代价仅是这一条读在冷启时仍发一次网络请求。
void queryClient.prefetchQuery(assetLogoManifestQueryOptions);
// 冷启动打点（SIG-155）：根布局模块级 bootstrap 跑完。
markStartup("rootLayoutModuleDone");

// React Navigation 主题：expo-router 的 NavigationContainer 默认 DefaultTheme（light）且**不**跟随系统
// colorScheme（见其源码 fork/NavigationContainer）——导航框架层（Tabs scene 容器 / 转场 card / 根容器 /
// modal 背景）会用它自己的底色，仅靠各屏 paint 盖住静止态，转场/未挂载瞬间/边缘即漏出。故必须显式喂一份
// 与当前 palette 对齐的主题，两个方向都消（暗色残留 / 白闪）。
function buildNavigationTheme(theme: ResolvedTheme, colors: ThemePalette) {
  const base = theme === "dark" ? DarkTheme : DefaultTheme;
  return {
    ...base,
    colors: {
      ...base.colors,
      background: colors.background,
      card: colors.background,
      border: colors.hair,
      text: colors.foreground,
      primary: colors.primary,
      notification: colors.short,
    },
  };
}

// push overlay 盖住 tab bar；首帧即开原生导航栏（SIGLA-1698：header 高首帧就对，量顶距的件不跳），
// 屏内 `Header` 挂载后补标题 / 槽位 / 配色（系统返回键 + 侧滑返回，SIGLA-1696）。
const PUSH_OVERLAY_OPTIONS = {
  ...PUSH_HEADER_BASE_OPTIONS,
  gestureEnabled: true,
  fullScreenGestureEnabled: true,
  gestureResponseDistance: { end: 24 },
} as const;

// `market/[...coin]` 一条路由兼两职（ADR-0180）：perp / spot 定位串是瞬时 replace 进 Trade 的中转，
// 不做转场；outcome 定位串落 Outcome 详情页（Browse 卡片 push 进来，SIGLA-2167），与其它 push overlay
// 同一套滑入 + 侧滑返回。按路由参数分档，不另开路由——深链 / 通知 / 分享链接仍走同一个定位串。
function marketRouteOptions({ route }: { route: { params?: object } }) {
  return isOutcomeDetailRoute(route.params) ? PUSH_OVERLAY_OPTIONS : MARKET_REDIRECT_OPTIONS;
}
const MARKET_REDIRECT_OPTIONS = { animation: "none" } as const;

// 两档各建一次并钉在模块级：主题只有 light/dark 两个取值，没有任何 per-render 的输入。
// 这样 `ThemeProvider value` 与 `screenOptions` 的引用在同一主题内恒定（导航树不会每帧重渲），
// 且不必在组件里手写 useMemo——React Compiler 已由 Expo config 启用，但能提到模块级的静态值本就
// 不该留在组件里。
const NAVIGATION_THEMES = {
  light: buildNavigationTheme("light", themePalettes.light),
  dark: buildNavigationTheme("dark", themePalettes.dark),
} as const;

// 顶层导航（从 RootLayout 拆出）。
// 展示数字走无 hook 的纯函数门面（ADR-0168），切档时以档位为 key 重挂导航树让全部数字重出；
// 导航状态存在容器里，重挂的 navigator 从中恢复，当前所在屏不丢。
function RootNavigator() {
  const colors = useThemeColors();
  const theme = useResolvedTheme();
  const numberFormat = useNumberFormat();
  // 冷启动打点（SIG-155）：导航树首次挂载。
  useEffect(() => markStartup("navigatorMounted"), []);

  return (
    <Stack
      key={numberFormat}
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        // 状态栏文字跟应用主题走（ADR-0367）：`UIViewControllerBasedStatusBarAppearance` 为 YES，
        // 样式的唯一来源是各屏的原生 `statusBarStyle`，RN 的 `<StatusBar>` 在 iOS 上是 no-op。
        // 深色底黑字 = 看不见，故 dark 档给 light。
        statusBarStyle: theme === "dark" ? "light" : "dark",
      }}
    >
      {/* 冷启动 Redirect 进 tabs 不做滑入：它是落点，不是一次导航（ADR-0240） */}
      <Stack.Screen name="(tabs)" options={{ animation: "none" }} />
      {/* deeplink redirect-adapter（issue 03）：perp / spot 无 header、瞬时 replace 走 Trade；
      outcome 是详情 push 页（见 marketRouteOptions）。 */}
      <Stack.Screen name="market/[...coin]" options={marketRouteOptions} />
      {/* push overlay 群（issue 05）：(tabs) 的同级兄弟屏，盖 tab bar。 */}
      {/* chart（行情详情屏）：币种块 + star 进原生导航栏（SIGLA-1697）。 */}
      <Stack.Screen name="chart" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="all-markets" options={PUSH_OVERLAY_OPTIONS} />
      {/* 旧 Markets 深链（SIGLA-2081）：瞬时 replace 到搜索 tab（ADR-0248），不做转场。 */}
      <Stack.Screen name="markets" options={{ animation: "none" }} />
      {/* Earn / Leaderboard（SIGLA-2081 起不在底栏）：push 页，深链 `sigla://earn?tab=…` / `sigla://leaderboard`。 */}
      <Stack.Screen name="earn" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="leaderboard" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="history" options={PUSH_OVERLAY_OPTIONS} />
      {/* Outcome Pro 交易屏（SIGLA-2166）：详情页 Pro 入口 push 进来，盖住 tab bar。 */}
      <Stack.Screen name="outcome-pro" options={PUSH_OVERLAY_OPTIONS} />
      {/* Outcome 全屏下单页（SIGLA-2168）：详情页 Buy Yes / No 进入；全屏 modal + 自绘顶栏
      （左上交易模式 / 右上关闭，无系统返回键）。 */}
      <Stack.Screen
        name="outcome-trade"
        options={{
          headerShown: false,
          presentation: "fullScreenModal",
          animation: "slide_from_bottom",
        }}
      />
      <Stack.Screen name="referrals" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="join/[code]" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="funding-comparison" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="fees" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="notifications" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="preferences" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="settings-appearance" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="settings-security" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-settings" options={PUSH_OVERLAY_OPTIONS} />
      {/* Bot 对话 / bot 资料（SIGLA-1673）：从 Bot 列表 push 进来。 */}
      <Stack.Screen name="bot-chat" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-detail" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-usage" options={PUSH_OVERLAY_OPTIONS} />
      {/* 执行端两屏（SIGLA-2261）：Bot 设置「Where bots run」与线程错误卡进入。 */}
      <Stack.Screen name="bot-computers" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-computer" options={PUSH_OVERLAY_OPTIONS} />
      {/* 连接三屏（SIGLA-2390）：Bot 设置「Connections」行与 bot 资料的 Connections 小节进入。 */}
      <Stack.Screen name="bot-connections" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-connection" options={PUSH_OVERLAY_OPTIONS} />
      {/* Skill 库五屏（SIGLA-2495，ADR-0307 §11）：Bot 设置「Skills」行进入。 */}
      <Stack.Screen name="bot-skills" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-skill" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-skill-edit" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-skill-import" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-skill-official" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-connection-grant" options={PUSH_OVERLAY_OPTIONS} />
      {/* 自加 MCP 添加与复核（SIGLA-2405，ADR-0295 §2）：连接页 Add 段 / 连接详情进入。 */}
      <Stack.Screen name="bot-mcp-add" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-mcp-review" options={PUSH_OVERLAY_OPTIONS} />
      {/* 连接前说明与授权交接（SIGLA-2392）：连接页 Add 段进入。 */}
      <Stack.Screen name="bot-connect" options={PUSH_OVERLAY_OPTIONS} />
      {/* 私信页（SIGLA-2135）：个人页 Message / Chats 列表的私信行 push 进来。 */}
      <Stack.Screen name="messages/[userId]" options={PUSH_OVERLAY_OPTIONS} />
      {/* 群页（SIGLA-2289）：建群后 / 群链接深链 push 进来。 */}
      <Stack.Screen name="groups/[groupId]" options={PUSH_OVERLAY_OPTIONS} />
      {/* 群目录（SIGLA-2301）：Chats 的 Groups 筛选 / 统一搜索 Groups 的 See all push 进来。 */}
      <Stack.Screen name="groups/index" options={PUSH_OVERLAY_OPTIONS} />
      {/* 群设置 push 屏与子页（SIGLA-2334，`mobile-group-settings*` 稿）：群页 ⋯ → Group settings。 */}
      <Stack.Screen name="group-settings/[groupId]/index" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="group-settings/[groupId]/profile" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="group-settings/[groupId]/channels" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="group-settings/[groupId]/channel" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="group-settings/[groupId]/members" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="group-settings/[groupId]/member" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="group-settings/[groupId]/invites" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="group-settings/[groupId]/requests" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="group-settings/[groupId]/moderation" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="group-settings/[groupId]/links" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="group-settings/[groupId]/words" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="group-settings/[groupId]/reports" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="group-settings/[groupId]/report" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="group-settings/[groupId]/appeal" options={PUSH_OVERLAY_OPTIONS} />
      {/* 分享卡片的会话选择器（SIGLA-2145）：分享入口 → store → 这里 push。 */}
      <Stack.Screen name="share-dm" options={PUSH_OVERLAY_OPTIONS} />
      {/* 个人资料（SIGLA-1631）：Settings → Account 的入口，仅 iOS testnet 可达。 */}
      <Stack.Screen name="profile" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="users/[userId]" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="users/link-error" options={PUSH_OVERLAY_OPTIONS} />
      {/* 交易员页（SIGLA-2102）：任意 HL 地址可看，不受个人主页能力开关限制。 */}
      <Stack.Screen name="traders/[address]" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="traders/link-error" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="profile/devices" options={PUSH_OVERLAY_OPTIONS} />
      {/* 扫码登录电脑 + 手机待签请求（ADR-0207）：push 呈现；确认面要切账户，不做 sheet。
          扫码两屏整屏暗底（见 ScanScreen 的 ThemeScope），状态栏固定浅色。 */}
      <Stack.Screen name="scan" options={{ ...PUSH_OVERLAY_OPTIONS, statusBarStyle: "light" }} />
      <Stack.Screen
        name="pair/[pairingId]"
        options={{ ...PUSH_OVERLAY_OPTIONS, statusBarStyle: "light" }}
      />
      <Stack.Screen name="sign-requests" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="desktop-approval" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-models" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-profile" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-templates" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-routines" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-trading" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="bot-trading-policy" options={PUSH_OVERLAY_OPTIONS} />
      {/* 策略脚本（SIGLA-1883）：列表 + 策略详情，Bot 首页「Strategies」行进入 */}
      <Stack.Screen name="strategies" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="strategy" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="strategy-backtest" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="strategy-deployment" options={PUSH_OVERLAY_OPTIONS} />
      {/* 开实盘流程（SIGLA-2053，只在手机上）：部署页「Go live with this setup」/ 策略页「Go live」进入 */}
      <Stack.Screen name="strategy-live-start" options={PUSH_OVERLAY_OPTIONS} />
      {/* 观察点库（SIG-213）：策略列表的 Observations 行进入，行进详情 */}
      <Stack.Screen name="strategy-observations" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="strategy-observation" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="colors" options={PUSH_OVERLAY_OPTIONS} />
      {/* 账户外壳 overlay（mobile-portfolio-account-shell）：从 Portfolio Header 进。
  receive 标题由屏内 Header 显示钱包名。 */}
      <Stack.Screen name="account-detail" options={PUSH_OVERLAY_OPTIONS} />
      {/* 移除账户确认（= mobile 登出，ADR-0173 决策 6）：原生 transparentModal 居中对话框——
  construct 上盖在 account-detail overlay 之上（居中销毁确认框，不是 bottom sheet）。 */}
      <Stack.Screen
        name="account-remove-confirm"
        options={{
          headerShown: false,
          presentation: "transparentModal",
          animation: "fade",
          contentStyle: { backgroundColor: "transparent" },
        }}
      />
      {/* bottom sheet 不建路由：各功能就地声明原生 sheet（`Sheet` + `useSheet`，ADR-0233）。 */}
      {/* vault 详情 overlay（mobile-earn-tab）：Explore › Vaults 列表行 push，back 单步回 Explore。 */}
      <Stack.Screen name="vault/[id]" options={PUSH_OVERLAY_OPTIONS} />
      {/* Prediction 详情 overlay（SIGLA-544）：列表卡 push，back 单步回列表。
  屏内 Header 用通用 `Market`，避免整句事件标题被截断。 */}
      <Stack.Screen name="prediction/[slug]" options={PUSH_OVERLAY_OPTIONS} />
      {/* 充提（ADR-0147 决策 1）：push 呈现，右滑返回；多步签名与到账等待不适合下拉可关的 modal。 */}
      <Stack.Screen name="deposit" options={PUSH_OVERLAY_OPTIONS} />
      <Stack.Screen name="withdraw" options={PUSH_OVERLAY_OPTIONS} />
    </Stack>
  );
}

export function RootLayout() {
  const theme = useResolvedTheme();
  const colorPreference = useColorPreference();
  const upTone = useUpTone();
  const navigationTheme = NAVIGATION_THEMES[theme];

  const content = (
    // gesture-handler 根包裹（PercentSlider / SwipeActions 等 RNGH 手势的共享 native 前置）——须是最外层。
    // bottom sheet 由各功能就地声明（原生 TrueSheet，ADR-0233），body 留在功能子树里，根部不再挂 sheet 宿主。
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* 主题变量根（SIGLA-520）：把当前 palette 以 NativeWind `vars()` 打进变量上下文，全部
          className 色 token 由此解析。**必须在 bootstrap 门之外**，boot spinner 也要吃到主题。
          原生 sheet 的 body 留在声明它的功能子树里，同样在本 View 之内。 */}
      <View className="flex-1" style={themeVarStyles.plain.base[theme][colorPreference][upTone]}>
        {/* Lingui Provider（ADR-0012）：包住整个导航树，<Trans>/useLingui 全应用可用。 */}
        <MobileBootstrapProvider>
          {/* 缓存选择性持久化（SIGLA-715）：冷启先从 `expo-sqlite/kv-store` 恢复**公共慢变**读
              （白名单在 `platform/query/queryPersistPolicy.ts`），账户金融态一律不落盘。恢复期间
              树内 `useQuery` 处于 `isRestoring` 不发请求，恢复完成后照常 background refetch。 */}
          <PersistQueryClientProvider
            client={queryClient}
            persistOptions={mobileQueryPersistOptions}
          >
            <SafeAreaProvider>
              <LocalAccountTree>
                <MobileFavoritesProvider>
                  {/* 用户资料会话（SIGLA-1631）：跟随活跃账户绑定 / 切换，冷启自动恢复尚未失效的会话。 */}
                  <UserSessionBridge />
                  {/* 资料内存缓存生命周期：即使资料页未挂载，退出 / 401 / 移除也会清对应身份的资料。 */}
                  <UserProfileCacheSync />
                  {/* Bot 线程 store / 本地副本：退出 / 401 / 切换账户即清（SIGLA-1897）。 */}
                  <BotThreadLifecycle />
                  <DmShareRouteSync />
                  <NotificationRuntime />
                  {/* active-market 自愈常驻挂载（issue 02/03）：非法 coin → 回落 default。 */}
                  <ActiveMarketReconciler />
                  {/* 首屏之后才挂的后台运行件（SIG-155）：手机待签 / 换机提示 / 云备份 / 交易容量租约 / 划转到账检测。 */}
                  <DeferredRuntimes />
                  {/* 当前 palette 喂给导航框架层（覆盖 expo-router 默认 DefaultTheme）——消 Tabs scene/
                      转场/根容器/modal 的底色断层。须在导航树内层、各 Navigator 之上。 */}
                  <ThemeProvider value={navigationTheme}>
                    {/* 壳级反馈通道（SIGLA-623）：sonner `<Toaster/>` 单点挂载（见下）。sonner 用模块级
                        store（`toast()` 命令式调用 + `<Toaster/>` 只负责渲染，不提供 context），且 iOS 默认把
                        Toaster 包进 `FullWindowOverlay`（独立 UIWindow，恒盖住 sheet）。故本 Toaster 只需挂在
                        根 View（NativeWind 主题变量）与 SafeAreaProvider（底部 inset）之内。 */}
                    <TradingWriteIntentProvider
                      explainer={EnableTradingSheet}
                      login={SetupWalletSheet}
                    >
                      {/* Chase 的客户端常驻 runner（SIGLA-494 / ADR-0103）——挂在写意图门之内
                          （生命周期 adapter 要读门 kind）、导航树之外（各屏的确认 / 平仓 sheet 都读得到会话）。
                          装配理由详见 MobileChaseRuntime 文件头。 */}
                      <MobileChaseRuntime>
                        {/* 展示数字走无 hook 的纯函数门面（ADR-0168），切档时以档位为 key 重挂导航树让
                              全部数字重出（同 web AppRoot 的 Outlet key）；provider 栈在 key 之上不重建。
                              导航状态存在容器里，重挂的 navigator 从中恢复，当前所在屏不丢。toast 在 key 之外，
                              是瞬态面；切档入口自己选完即关 sheet，不另订阅偏好。 */}
                        <RootNavigator />
                        {/* 壳级反馈 Toaster 单点挂载（SIGLA-623）：位置不影响可见性（见上）。 */}
                        <FeedbackToaster />
                        {/* App 锁 / 隐私遮罩（SIGLA-1494）：最后一个兄弟 ⇒ 压在导航树之上。 */}
                        <AppLockGate />
                        {/* 强制升级页（ADR-0319 §6）：服务端拒了本原生版本即阻断式盖住一切，压在 App 锁之上。 */}
                        <ForcedUpgradeGate />
                      </MobileChaseRuntime>
                    </TradingWriteIntentProvider>
                  </ThemeProvider>
                </MobileFavoritesProvider>
              </LocalAccountTree>
            </SafeAreaProvider>
          </PersistQueryClientProvider>
        </MobileBootstrapProvider>
      </View>
    </GestureHandlerRootView>
  );

  return <MobileShellProviders>{content}</MobileShellProviders>;
}
