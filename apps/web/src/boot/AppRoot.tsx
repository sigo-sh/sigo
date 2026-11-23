// App 根（providers + 副作用 + Outlet）。
// 单独成模块、由 __root.tsx **lazy** 加载，使 SPA prerender 的服务端 shell
// 不把钱包/页面等"假定浏览器环境"的模块图拉进服务端加载期。
// dev-only：vite-plugin-react-click-to-component 运行时（Alt+右键跳源码）。TanStack Start
// 自渲 document 不走 transformIndexHtml，必须在 client 入口手动 import 才能注入；prod build
// 时插件 load 返回空模块，无副作用。
// eslint-disable-next-line import-x/no-extraneous-dependencies -- dev-only 工具，故意留在 devDependencies（prod build 被插件清空）
import "vite-plugin-react-click-to-component/client";

import { Suspense, useEffect, useState } from "react";
import { ErrorBoundary } from "react-error-boundary";
import { I18nProvider } from "@lingui/react";
import { Outlet } from "@tanstack/react-router";

import { TradingWriteIntentProvider } from "@sigla/account";
import { walletCapabilitiesOf } from "@sigla/account/shell";
import { botRuntimeSlot, type BotRuntime } from "@sigla/bot";
import { connectorsRuntimeSlot, type ConnectorsRuntime } from "@sigla/connectors";
import { executionTargetRuntimeSlot, type ExecutionTargetRuntime } from "@sigla/execution-target";
import {
  bindFundsDeviceStorage,
  createFundsRuntime,
  fundsRuntimeSlot,
  type FundsRuntimeDeps,
} from "@sigla/funds";
import { isSupportedLocale } from "@sigla/i18n-locales";
import { createLendingRuntime, lendingRuntimeSlot, type LendingRuntimeDeps } from "@sigla/lending";
import { modelAccessRuntimeSlot, type ModelAccessRuntime } from "@sigla/model-access";
import { reportBoundaryError } from "@sigla/observability/browser";
import { createOutcomeRuntime, outcomeRuntimeSlot, type OutcomeRuntimeDeps } from "@sigla/outcome";
import { createPerpsRuntime, perpsRuntimeSlot, type PerpsRuntimeDeps } from "@sigla/perps";
import {
  createPortfolioRuntime,
  portfolioRuntimeSlot,
  type PortfolioRuntimeDeps,
} from "@sigla/portfolio";
import {
  createPredictionRuntime,
  predictionRuntimeSlot,
  type PredictionRuntimeDeps,
} from "@sigla/prediction";
import { configurePredictionDeviceStorage, predictionApiLocale } from "@sigla/prediction/shell";
import {
  createReferralRuntime,
  referralRuntimeSlot,
  type ReferralRuntimeDeps,
} from "@sigla/referrals";
import { routinesRuntimeSlot, type RoutinesRuntime } from "@sigla/routines";
import {
  bindRuntime,
  bindRuntimes,
  RuntimeRegistryProvider,
  type RuntimeBinders,
} from "@sigla/runtime-registry";
import {
  createHlBookGroupingPreferenceStore,
  createHyperliquidRealtime,
  createInfoClient,
  createInfoClientRuntime,
  numberFormatConfig,
  PUBLIC_FEED_GRACE_MS,
} from "@sigla/shared-kernel";
import { skillsRuntimeSlot, type SkillsRuntime } from "@sigla/skills";
import { createSocialRuntime, socialRuntimeSlot, type SocialRuntimeDeps } from "@sigla/social";
import { createSpotRuntime, spotRuntimeSlot, type SpotRuntimeDeps } from "@sigla/spot";
import {
  bindStakingPreferenceStorage,
  createStakingRuntime,
  stakingRuntimeSlot,
  type StakingRuntimeDeps,
} from "@sigla/staking";
import { strategyRuntimeSlot, type StrategyRuntime } from "@sigla/strategy";
import { tradeExecutionRuntimeSlot, type TradeExecutionRuntime } from "@sigla/trade-execution";
import { domAnimation, LazyMotion, MotionConfig } from "@sigla/uikit/motion";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";
import { createUserRuntime, userRuntimeSlot, type UserRuntimeDeps } from "@sigla/users";
import {
  bindVaultsPreferenceStorage,
  createVaultsRuntime,
  vaultsRuntimeSlot,
  type VaultsRuntimeDeps,
} from "@sigla/vaults";

import { EnableTradingExplainer } from "@/account";
import { ChaseRiskBanner } from "@/layout/chase/ChaseRiskBanner";
import { ChaseRuntime } from "@/layout/chase/ChaseRuntime";
import { AppAuthProviders } from "@/layout/components/AppAuthProviders";
import { useHyperliquidAuth } from "@/platform/auth";
import { activateLinguiLocale, i18n } from "@/platform/i18n/lingui";
import { useLocaleLang, useLocaleStore, useSetLang } from "@/platform/i18n/localeStore";
import { UIKitLocaleProvider } from "@/platform/i18n/UIKitLocaleProvider";
import { __startPerfMonitor } from "@/platform/observability/perfMonitor";
import {
  bindSentryUser,
  initWebSentry,
  scheduleSentryProbe,
} from "@/platform/observability/sentry";

import { AppToaster } from "./AppToaster";
import { bindPlatformRuntime, platformRuntime } from "./platformRuntime";

import "@/platform/observability/wsTap"; // dev-only：装 window.__hlTap WS 帧 tap（早于 transport 建连）

import {
  bindLeaderboardPreferenceStorage,
  createLeaderboardRuntime,
  leaderboardRuntimeSlot,
  type LeaderboardRuntimeDeps,
} from "@sigla/leaderboard";
import {
  configureMarketSelectorPreferencesStorage,
  configureRecentMarketsStorage,
} from "@sigla/market-selector";
import {
  configureTradeSettingsStorage,
  startNumberFormatBridge,
  startTransactionExpiryBridge,
  useNumberFormat,
} from "@sigla/trade-settings";
import { useApplyTradeTheme } from "@sigla/trade-settings/web";

import { queryClient } from "@/boot/queryClient";
import { assetLogoManifestQueryOptions } from "@/platform/asset-branding/useAssetLogo";
import { BotThreadLifecycle } from "@/platform/bot/BotThreadLifecycle";
import {
  webBotOrigin,
  webBotRuntime,
  webConnectorsRuntime,
  webExecutionOrigin,
  webExecutionTargetRuntime,
  webModelAccessRuntime,
  webRoutinesRuntime,
  webSkillsRuntime,
  webTradeExecutionRuntime,
} from "@/platform/bot/webBotRuntime";
import { ClientVersionBlocker } from "@/platform/client-version/ClientVersionBlocker";
import { installWebClientVersion } from "@/platform/client-version/webClientVersion";
import { hydrateWebFavorites } from "@/platform/favorites/hydrateWebFavorites";
import { WebFavoritesRuntime } from "@/platform/favorites/WebFavoritesRuntime";
import { bindWebFavorites } from "@/platform/favorites/webUserFavorites";
import { HyperliquidConnectionProvider } from "@/platform/realtime/HyperliquidConnectionProvider";
import { getAppLanguage } from "@/platform/routing/webBridge";
import { configureShellAdapter, shellAdapter } from "@/platform/shell-adapter/shellAdapter";
import { useSyncTitleBarColorScheme } from "@/platform/shell-adapter/titleBar";
import { BackgroundFillNotifications } from "@/platform/shell/BackgroundFillNotifications";
import { BootFallback } from "@/platform/shell/BootFallback";
import { browserOnlineSignal } from "@/platform/shell/browserOnlineSignal";
import { DmSystemNotifications } from "@/platform/shell/DmSystemNotifications";
import {
  apiBaseUrl,
  appNetwork,
  isDesktopShell,
  sentryDsn,
  sentryProbe,
} from "@/platform/shell/env";
import { CommonError } from "@/platform/shell/Error";
import { FillSound } from "@/platform/shell/FillSound";
import { FillSystemNotifications } from "@/platform/shell/FillSystemNotifications";
import { useOpenDeposit } from "@/platform/shell/fundingDialogStore";
import { InfoTransportHealthProvider } from "@/platform/shell/InfoTransportHealthProvider";
import { ShellAppUpdates } from "@/platform/shell/ShellAppUpdates";
import { ShellDeepLinks } from "@/platform/shell/ShellDeepLinks";
import { ShellSecurityNotices } from "@/platform/shell/ShellSecurityNotices";
import { DmShareDialog } from "@/platform/social/DmShareDialog";
import { webSocialRuntime } from "@/platform/social/webSocialRuntime";
import { webStrategyOrigin, webStrategyRuntime } from "@/platform/strategy/webStrategyRuntime";
import { useApplyTheme, useThemeStore } from "@/platform/theme/theme";
import { startOrderPanelPreferencesBridge } from "@/platform/trade/orderPanelPreferencesBridge";
import {
  dropLegacyTradeLayoutKeys,
  webTradeSettingsStorage,
} from "@/platform/trade/webTradeSettingsStorage";
import { webUserSession } from "@/platform/users/webUserSession";
import { WebUserSessionSync } from "@/platform/users/WebUserSessionSync";
import { webVaultsPreferenceStorage } from "@/platform/vaults/webVaultsPreferenceStorage";

import { selectedShellAdapter } from "./selectShellAdapter";

// 壳平台适配器（ADR-0210 §2）：早于任何消费方，故在这个 client-only 入口的模块顶层装入。
configureShellAdapter(selectedShellAdapter);

// 用构建期锁定的目标网络（.env 的 NETWORK）播种 HL networkConfig 默认值。
// 壳级 HL realtime 在这里首次消费 networkConfig；AppAuthProviders 的静态依赖会更早求值，
// 因此 DEV master source 在自身初始化时也按同一 appNetwork 播种。
// seedDefaultNetwork 内部已 guard：仅当 localStorage 无 sigla.network（用户从未在
// app 内手切过）时生效，且不写持久化——保留「默认值」语义、不覆盖用户显式选择。
// 修复：此前 NETWORK env 从未喂给 networkConfig（seed 无调用方），默认硬回退 mainnet，
// 导致新 origin（如换端口）首次进来把 /info 打到 mainnet → 账户/仓位查不到。
// 非 DEV（部署产物）：网络 = 构建期常量，锁定并忽略 / 清掉残留的 sigla.network（SIGLA-1398 包 E）；
// DEV 才保留运行时切网与上面的「默认值」播种语义。
if (import.meta.env.DEV) platformRuntime.network.seedDefaultNetwork(appNetwork);
else platformRuntime.network.lockNetwork(appNetwork);
// 错误上报（ADR-0317）：网络已锁定之后、任何业务请求之前初始化，自家 api / bot / strategy 的请求才带上 trace 头。
// 构建期没给 `SIGLA_PUBLIC_SENTRY_DSN` = 不初始化。
initWebSentry({
  dsn: sentryDsn,
  network: appNetwork,
  isDev: import.meta.env.DEV,
  isDesktopShell,
  firstPartyOrigins: [apiBaseUrl, webBotOrigin(), webStrategyOrigin()],
});
scheduleSentryProbe(sentryProbe);
// 模块顶层副作用的 HMR 收尾，文件末尾统一注册一次：Vite 每模块只留最后一个 dispose 回调
// （client 里 `disposeMap.set(ownerPath, cb)`），分开注册只有最后那个会跑（SIGLA-954）。
const hmrDisposers: Array<() => void> = [];
// 最低客户端版本闸（ADR-0319 §6）：自家 api / bot / strategy / execution 的请求带上 `X-Sigla-App-Version`、WS 带 `sigla_app`，
// 被 426 拒后 web 刷新一次 / 桌面进更新框（`ClientVersionBlocker`）。在任何业务请求之前装入。
hmrDisposers.push(
  installWebClientVersion({
    appVersion: shellAdapter().clientAppVersion(),
    origins: [apiBaseUrl, webBotOrigin(), webStrategyOrigin(), webExecutionOrigin()],
  }),
);
// HMR 会重执行本模块：不收旧 realtime 就每次热更多泄漏一条 HL WS（含重连循环），叠满 HL per-IP
// 连接上限后触发重连风暴（SIGLA-954）。
// 订阅越过 HL 每 IP 配额时经壳的错误上报通道报一次（ADR-0324 决定 5；壳尚无遥测，落 console）。
const {
  realtime: hyperliquidRealtime,
  connection: hyperliquidConnection,
  close: closeHyperliquidRealtime,
} = createHyperliquidRealtime(platformRuntime.network, {
  onlineSignal: browserOnlineSignal,
  onQuotaExceeded: (error) =>
    console.warn("[hl-ws] subscription quota exceeded", error.toLogContext()),
});
hmrDisposers.push(closeHyperliquidRealtime);
const orderBookPreferences = createHlBookGroupingPreferenceStore();
const infoClientRuntime = createInfoClientRuntime(platformRuntime.network);

/** 本壳要装配的全部 context——加一个 context 就往这里加一个字段，漏了 binder 即 tsc 报错。 */
interface WebRuntimeDeps {
  readonly portfolio: PortfolioRuntimeDeps;
  readonly staking: StakingRuntimeDeps;
  readonly vaults: VaultsRuntimeDeps;
  readonly perps: PerpsRuntimeDeps;
  readonly spot: SpotRuntimeDeps;
  readonly lending: LendingRuntimeDeps;
  readonly outcome: OutcomeRuntimeDeps;
  readonly prediction: PredictionRuntimeDeps;
  readonly funds: FundsRuntimeDeps;
  readonly referral: ReferralRuntimeDeps;
  /** 公开榜单 stats（不经 HL InfoClient，无壳侧依赖）。 */
  readonly leaderboard: LeaderboardRuntimeDeps;
  readonly users: UserRuntimeDeps;
  readonly bot: BotRuntime;
  /** 云电脑 / 桌面节点：所有者会话读取口（与 bot 同一份会话）。 */
  readonly executionTarget: ExecutionTargetRuntime;
  readonly modelAccess: ModelAccessRuntime;
  readonly connectors: ConnectorsRuntime;
  readonly routines: RoutinesRuntime;
  readonly skills: SkillsRuntime;
  /** 交易执行环境（SIG-89）：委托 / 交易策略 / 交易审批结算直连 apps/execution，会话与 bot 同一份。 */
  readonly tradeExecution: TradeExecutionRuntime;
  /** 策略脚本（SIGLA-1978）：strategy Worker origin / 所有者会话凭据。 */
  readonly strategy: StrategyRuntime;
  /** 社交（ADR-0237 / ADR-0252）：私信客户端，会话列表的第二条摘要流。 */
  readonly social: SocialRuntimeDeps;
}

const webRuntimeDeps: WebRuntimeDeps = {
  users: { session: webUserSession.session },
  bot: webBotRuntime,
  executionTarget: webExecutionTargetRuntime,
  modelAccess: webModelAccessRuntime,
  connectors: webConnectorsRuntime,
  routines: webRoutinesRuntime,
  skills: webSkillsRuntime,
  tradeExecution: webTradeExecutionRuntime,
  strategy: webStrategyRuntime,
  // 私信客户端（SIGLA-2134）：收件箱 WS → 会话列表，会话 WS → 私信页。
  social: webSocialRuntime,
  portfolio: { infoClient: infoClientRuntime.infoClient },
  staking: { infoClient: infoClientRuntime.infoClient },
  // Vault Account State 订多地址账户流：与交易页共用同一条 WS（SIGLA-985）。
  vaults: {
    infoClient: infoClientRuntime.infoClient,
    network: platformRuntime.network.getCurrentNetwork(),
    ...hyperliquidRealtime,
  },
  // 公共行情给宽限期：交易页在 perps / spot 之间换页时中间那一瞬零引用——按「归零即擦」
  // 会把刚看过的盘口/涨跌清成骨架。账户维度 feed 不在此列（见各 runtime）。
  perps: {
    infoClient: infoClientRuntime.infoClient,
    network: platformRuntime.network.getCurrentNetwork(),
    orderBookPreferences,
    publicFeedGraceMs: PUBLIC_FEED_GRACE_MS,
    // 下单离线预检（ADR-0187 决策 5）：`navigator.onLine === false` 可信（确实离线），不发请求。
    isOnline: () => browserOnlineSignal.getSnapshot(),
    ...hyperliquidRealtime,
  },
  spot: {
    infoClient: createInfoClient(platformRuntime.network),
    network: platformRuntime.network.getCurrentNetwork(),
    orderBookPreferences,
    publicFeedGraceMs: PUBLIC_FEED_GRACE_MS,
    // 下单离线预检（ADR-0187 决策 5），与 perps 同一信号。
    isOnline: () => browserOnlineSignal.getSnapshot(),
    ...hyperliquidRealtime,
  },
  // Earn Action History 订 HL 账本：与 funds 充值检测共用同一条 WS（ADR-0165 §4）。
  lending: {
    infoClient: createInfoClient(platformRuntime.network),
    // Earn 写离线预检（ADR-0187 决策 5），与 perps / spot 同一信号。
    isOnline: () => browserOnlineSignal.getSnapshot(),
    ...hyperliquidRealtime,
  },
  outcome: {
    infoClient: createInfoClient(platformRuntime.network),
    network: platformRuntime.network.getCurrentNetwork(),
    orderBookPreferences,
    // 下单 / 平仓离线预检（ADR-0187 决策 5），与 perps / spot 同一信号。
    isOnline: () => browserOnlineSignal.getSnapshot(),
    ...hyperliquidRealtime,
  },
  // prediction 走 Polymarket 基建、不吃任何 HL adapter：空 deps = 用 context 内封装的 browser runtime。
  prediction: {},
  // 充值到账检测订 HL 账本：与交易页共用同一条 WS（ADR-0155）；提现到账读 Arbitrum，
  // RPC 与合约地址取 networkConfig（ADR-0156）；充值来源 tx 的 receipt 读 Arbitrum / HyperEVM（ADR-0158）；
  // HyperEVM 提现到账扫 system tx（ADR-0159）。
  funds: {
    infoClient: infoClientRuntime.infoClient,
    arbitrum: platformRuntime.network,
    depositSourceChains: platformRuntime.network,
    hyperEvm: platformRuntime.network,
    ...hyperliquidRealtime,
  },
  referral: { infoClient: infoClientRuntime.infoClient },
  leaderboard: {},
};

const webRuntimeBinders: RuntimeBinders<WebRuntimeDeps> = {
  users: (deps) => bindRuntime(userRuntimeSlot, createUserRuntime(deps)),
  bot: (deps) => bindRuntime(botRuntimeSlot, deps),
  executionTarget: (deps) => bindRuntime(executionTargetRuntimeSlot, deps),
  modelAccess: (deps) => bindRuntime(modelAccessRuntimeSlot, deps),
  connectors: (deps) => bindRuntime(connectorsRuntimeSlot, deps),
  routines: (deps) => bindRuntime(routinesRuntimeSlot, deps),
  skills: (deps) => bindRuntime(skillsRuntimeSlot, deps),
  tradeExecution: (deps) => bindRuntime(tradeExecutionRuntimeSlot, deps),
  strategy: (deps) => bindRuntime(strategyRuntimeSlot, deps),
  social: (deps) => bindRuntime(socialRuntimeSlot, createSocialRuntime(deps)),
  portfolio: (deps) => bindRuntime(portfolioRuntimeSlot, createPortfolioRuntime(deps)),
  staking: (deps) => bindRuntime(stakingRuntimeSlot, createStakingRuntime(deps)),
  vaults: (deps) => bindRuntime(vaultsRuntimeSlot, createVaultsRuntime(deps)),
  perps: (deps) => bindRuntime(perpsRuntimeSlot, createPerpsRuntime(deps)),
  spot: (deps) => bindRuntime(spotRuntimeSlot, createSpotRuntime(deps)),
  lending: (deps) => bindRuntime(lendingRuntimeSlot, createLendingRuntime(deps)),
  outcome: (deps) => bindRuntime(outcomeRuntimeSlot, createOutcomeRuntime(deps)),
  prediction: (deps) => bindRuntime(predictionRuntimeSlot, createPredictionRuntime(deps)),
  funds: (deps) => bindRuntime(fundsRuntimeSlot, createFundsRuntime(deps)),
  referral: (deps) => bindRuntime(referralRuntimeSlot, createReferralRuntime(deps)),
  leaderboard: (deps) => bindRuntime(leaderboardRuntimeSlot, createLeaderboardRuntime(deps)),
};

function createWebRuntimes() {
  return [...bindRuntimes(webRuntimeDeps, webRuntimeBinders), bindPlatformRuntime()];
}
// RuntimeRegistryProvider 把 runtimes 存在 useState，Fast Refresh 会保留它：HMR 换了新 realtime、
// 旧的已被 dispose 关掉，页面却仍挂旧 runtime，订阅停在已关闭的 WS 上。key 随模块每次执行换值，
// 强制 provider 子树按新 runtimes 重挂（oxc 的 refresh 不认 `@refresh reset`）。生产只执行一次，key 恒定。
const runtimeRegistryKey = crypto.randomUUID();
// 本机收藏恢复 / 云端收藏接线失败不阻塞启动：收藏退回本机集合，留一条日志供排查（SIGLA-1709）。
void hydrateWebFavorites()
  .then(bindWebFavorites)
  .catch((error: unknown) => {
    console.warn("Failed to set up favorites:", error);
  });
void configurePredictionDeviceStorage(globalThis.localStorage);
void bindFundsDeviceStorage(globalThis.localStorage);
// AppRoot 只在 client lazy chunk 求值；同步 Web adapter 因此可在任何消费方首渲前完成恢复。
void configureTradeSettingsStorage(webTradeSettingsStorage);
dropLegacyTradeLayoutKeys();
// 数字格式偏好 → kernel 展示门面（SIGLA-1038）；同步 storage 已恢复，首渲即按用户档位出数。
hmrDisposers.push(startNumberFormatBridge((format) => numberFormatConfig.set(format)));
// Transaction Delay Protection 开关 → kernel `transactionExpiry`（SIGLA-1022）：交易写路径签名时现取。
hmrDisposers.push(startTransactionExpiryBridge(platformRuntime.transactionExpiry));
void configureMarketSelectorPreferencesStorage(webTradeSettingsStorage);
void configureRecentMarketsStorage(webTradeSettingsStorage);
bindVaultsPreferenceStorage(webVaultsPreferenceStorage);
bindLeaderboardPreferenceStorage(globalThis.localStorage);
bindStakingPreferenceStorage(globalThis.localStorage);
hmrDisposers.push(startOrderPanelPreferencesBridge());

predictionApiLocale.set(useLocaleStore.getState().lang);
const stopPredictionLocaleSync = useLocaleStore.subscribe((state, previousState) => {
  predictionApiLocale.set(state.lang);
  if (state.lang !== previousState.lang) {
    void queryClient.invalidateQueries({ queryKey: ["prediction"] });
  }
});
hmrDisposers.push(stopPredictionLocaleSync);
// Sentry 用户 = 哈希后的 users user_id（ADR-0317 §3）：登录后设、登出清空。
hmrDisposers.push(bindSentryUser(webUserSession.session));
// 生产无 import.meta.hot，整段被摇掉。
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    hmrDisposers.forEach((dispose) => dispose());
  });
}

// 品牌图 manifest 与首屏业务数据并行，避免可见币对挂载后才开始第一段网络请求。
void queryClient.prefetchQuery(assetLogoManifestQueryOptions);

function useAppSideEffects() {
  const lang = useLocaleLang();
  const setLang = useSetLang();

  // 配色档/冷暖涨跌轴 → documentElement 上的 `--long`/`--short` 等自定义属性，全 App 一致
  // （非交易页的 text-long/text-short 一并继承）。ADR-0366 起两档同值，不再按主题压暗。
  const theme = useThemeStore((state) => state.theme);
  useApplyTradeTheme(theme);
  useSyncTitleBarColorScheme(theme);

  useEffect(() => {
    window.__startPerfMonitor = __startPerfMonitor;
  }, []);

  useEffect(() => {
    const sync = async () => {
      const urlParams = new URLSearchParams(window.location.search);
      const urllang = urlParams.get("lang");
      let appLang = (await getAppLanguage()) || urllang || lang;
      if (typeof appLang !== "string") appLang = "";
      const systemLang = isSupportedLocale(appLang) ? appLang : lang;
      if (systemLang !== lang) setLang(systemLang);
    };
    void sync();
  }, [lang, setLang]);

  // 水合会抹掉 THEME_BOOTSTRAP 打的 data-theme/.dark，这里重打（landing 侧同调，见 useApplyTheme）。
  useApplyTheme();

  // 把当前 locale 加载并激活给 Lingui i18n 单例（默认 locale 静态入包不走网络，其余 lazy；
  // 未知 locale 回退 en-US）。catalog 就绪前 i18nReady=false → AppRoot 渲 BootFallback
  // （与 ClientOnly+Suspense 用同一个组件——但**不是同一个 DOM 节点**：跨边界切换会重挂、
  // 水波动画从头起，接缝是「顿一下」不是「零缝」），避免 I18nProvider 在 catalog 未就绪时
  // 闪 hash。切语言时旧 locale 仍 active 直到新的就绪，平滑。
  const [i18nReady, setI18nReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    // catch 必须有：catalog chunk 取数失败（跨部署的陈旧 hash / 断网）时 promise 会 reject，
    // 且 reject 发生在渲染之外、下面那道 ErrorBoundary 接不到。没有 catch 就是**永久转圈**
    // ——这是引入 BootFallback 才出现的新失败模式（改前渲 null，用户至少知道该刷新）。
    // 放行比卡住诚实：Lingui 缺译回退源文本，界面是英文但可用。
    void activateLinguiLocale(lang)
      .catch(() => undefined)
      .then(() => {
        if (!cancelled) setI18nReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [lang]);

  return i18nReady;
}

export function AppRoot() {
  const i18nReady = useAppSideEffects();

  if (!i18nReady) return <BootFallback slot="i18n" />;

  const content = (
    <I18nProvider i18n={i18n}>
      <ErrorBoundary FallbackComponent={CommonError} onError={reportBoundaryError}>
        <AppAuthProviders>
          <UIKitLocaleProvider>
            <AppRuntimeShell />
          </UIKitLocaleProvider>
        </AppAuthProviders>
      </ErrorBoundary>
    </I18nProvider>
  );

  return (
    <InfoTransportHealthProvider source={infoClientRuntime.health}>
      <HyperliquidConnectionProvider source={hyperliquidConnection}>
        {/* 九个 context 的 runtime 共用同一张 registry（ADR-0135）：装配深度恒为一层，
          再加 context 只是往上面的 deps/binders 记录里加一行。 */}
        <RuntimeRegistryProvider key={runtimeRegistryKey} create={createWebRuntimes}>
          {content}
        </RuntimeRegistryProvider>
      </HyperliquidConnectionProvider>
    </InfoTransportHealthProvider>
  );
}

function AppRuntimeShell() {
  const openDeposit = useOpenDeposit();
  // 展示数字走无 hook 的纯函数门面（ADR-0168），切档时以档位为 key 重挂路由树让全部数字重出；
  // provider 栈在 key 之上不受影响（订阅 / runtime 不重建），偏好切换是低频操作，重挂代价可接受。
  const numberFormat = useNumberFormat();
  const { masterWallet } = useHyperliquidAuth();
  const onPhone = walletCapabilitiesOf(masterWallet).approvesOnPhone;

  return (
    <TradingWriteIntentProvider
      onOpenDeposit={openDeposit}
      renderExplainer={(props) => <EnableTradingExplainer {...props} approvesOnPhone={onPhone} />}
    >
      <BackgroundFillNotifications realtime={hyperliquidRealtime} />
      <FillSound realtime={hyperliquidRealtime} />
      <FillSystemNotifications realtime={hyperliquidRealtime} />
      <DmSystemNotifications />
      <DmShareDialog />
      <ShellDeepLinks />
      <ShellAppUpdates />
      <ClientVersionBlocker />
      <ShellSecurityNotices />
      <WebUserSessionSync />
      <WebFavoritesRuntime />
      <BotThreadLifecycle />
      <ChaseRuntime>
        {/* 全站动画基建（ADR-0022）：domAnimation 特性懒加载 + strict 强制用 `m` 不用 `motion`；
            reducedMotion="user" 让全站自动遵从系统「减少动态效果」无障碍设置。 */}
        <LazyMotion features={domAnimation} strict>
          <MotionConfig reducedMotion="user">
            <TooltipProvider delayDuration={700}>
              <ChaseRiskBanner />
              {/* 路由 lazy 加载 suspend 到这个边界，而非 __root 里包 AppRoot 的 Suspense,
                否则切路由会卸载重挂整个 provider 栈（订阅 repo "already disposed"）。 */}
              {/* fallback 同为 BootFallback：首屏路由 chunk 未到时不能再退回黑屏。 */}
              <Suspense fallback={<BootFallback slot="route" />}>
                <Outlet key={numberFormat} />
              </Suspense>
              <AppToaster />
            </TooltipProvider>
          </MotionConfig>
        </LazyMotion>
      </ChaseRuntime>
    </TradingWriteIntentProvider>
  );
}
