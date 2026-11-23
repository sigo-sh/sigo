// @refresh reset
// RuntimeRegistryProvider 把 runtimes 存在 useState：Fast Refresh 重执行本模块后旧 realtime 已被
// dispose 关掉，不强制重挂就会留在旧 runtime、订阅停在已关闭的 WS 上（SIGLA-954）。
import type { ReactNode } from "react";
import { onlineManager } from "@tanstack/react-query";

import { botRuntimeSlot, type BotRuntime } from "@sigla/bot";
import { connectorsRuntimeSlot, type ConnectorsRuntime } from "@sigla/connectors";
import { executionTargetRuntimeSlot, type ExecutionTargetRuntime } from "@sigla/execution-target";
import { createFundsRuntime, fundsRuntimeSlot, type FundsRuntimeDeps } from "@sigla/funds";
import {
  createLeaderboardRuntime,
  leaderboardRuntimeSlot,
  type LeaderboardRuntimeDeps,
} from "@sigla/leaderboard";
import { createLendingRuntime, lendingRuntimeSlot, type LendingRuntimeDeps } from "@sigla/lending";
import { modelAccessRuntimeSlot, type ModelAccessRuntime } from "@sigla/model-access";
import { createOutcomeRuntime, outcomeRuntimeSlot, type OutcomeRuntimeDeps } from "@sigla/outcome";
import { createPerpsRuntime, perpsRuntimeSlot, type PerpsRuntimeDeps } from "@sigla/perps";
import {
  createPortfolioRuntime,
  portfolioRuntimeSlot,
  type PortfolioRuntimeDeps,
} from "@sigla/portfolio";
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
  createHyperliquidRealtime,
  createInfoClient,
  PUBLIC_FEED_GRACE_MS,
} from "@sigla/shared-kernel";
import { skillsRuntimeSlot, type SkillsRuntime } from "@sigla/skills";
import { createSocialRuntime, socialRuntimeSlot, type SocialRuntimeDeps } from "@sigla/social";
import { createSpotRuntime, spotRuntimeSlot, type SpotRuntimeDeps } from "@sigla/spot";
import { createStakingRuntime, stakingRuntimeSlot, type StakingRuntimeDeps } from "@sigla/staking";
import { strategyRuntimeSlot, type StrategyRuntime } from "@sigla/strategy";
import { tradeExecutionRuntimeSlot, type TradeExecutionRuntime } from "@sigla/trade-execution";
import { createUserRuntime, userRuntimeSlot, type UserRuntimeDeps } from "@sigla/users";
import { createVaultsRuntime, vaultsRuntimeSlot, type VaultsRuntimeDeps } from "@sigla/vaults";

import {
  mobileBotRuntime,
  mobileConnectorsRuntime,
  mobileExecutionTargetRuntime,
  mobileModelAccessRuntime,
  mobileRoutinesRuntime,
  mobileSkillsRuntime,
  mobileTradeExecutionRuntime,
} from "../platform/bot/mobileBotRuntime";
import { createMobileOrderBookPreferences } from "../platform/order-book/mobileOrderBookPreferences";
import { installDevChannelDrop } from "../platform/realtime/devChannelDrop";
import { mobileOnlineSignal } from "../platform/realtime/mobileOnlineSignal";
import { mobileSocialRuntime } from "../platform/social/mobileSocialRuntime";
import { mobileStrategyRuntime } from "../platform/strategy/mobileStrategyRuntime";
import { mobileUserSession } from "../platform/users/mobileUserSession";
import { bindPlatformRuntime, platformRuntime } from "./platformRuntime";

// 注入宿主在线信号（ADR-0324 决定 6）：断网 / 进后台不必等 keepAlive 超时，连接态当场转 offline。
// Fast Refresh 改到本模块（或其非组件依赖）会重执行它：不收旧 realtime 就每次热更多泄漏一条
// HL WS（SIGLA-954）。module.hot 只在 Metro dev 注入，生产 bundle 为 undefined。
// 订阅越过 HL 每 IP 配额时经壳的错误上报通道报一次（ADR-0324 决定 5；壳尚无遥测，落 console）。
// dev-only 断流入口：须早于下面构造第一条 HL socket（release 恒不安装）。
installDevChannelDrop();
const { realtime: hyperliquidRealtime, close: closeHyperliquidRealtime } =
  createHyperliquidRealtime(platformRuntime.network, {
    onlineSignal: mobileOnlineSignal,
    onQuotaExceeded: (error) =>
      console.warn("[hl-ws] subscription quota exceeded", error.toLogContext()),
  });
module.hot?.dispose(closeHyperliquidRealtime);
const orderBookPreferences = createMobileOrderBookPreferences();
const infoClient = createInfoClient(platformRuntime.network);

/** 本壳要装配的全部 context——加一个 context 就往这里加一个字段，漏了 binder 即 tsc 报错。 */
interface MobileRuntimeDeps {
  readonly portfolio: PortfolioRuntimeDeps;
  /** Portfolio 的 Interest 视图消费 lending 的 Earn Interest 读模型（ADR-0165 §4）。 */
  readonly lending: LendingRuntimeDeps;
  readonly staking: StakingRuntimeDeps;
  readonly referral: ReferralRuntimeDeps;
  /** 公开榜单 stats（不经 HL InfoClient，无壳侧依赖）。 */
  readonly leaderboard: LeaderboardRuntimeDeps;
  readonly vaults: VaultsRuntimeDeps;
  readonly perps: PerpsRuntimeDeps;
  readonly spot: SpotRuntimeDeps;
  readonly outcome: OutcomeRuntimeDeps;
  readonly funds: FundsRuntimeDeps;
  /** 非金融用户会话（SIGLA-1631）；资料写用例随 SIGLA-1632/1633 复用同一 controller。 */
  readonly users: UserRuntimeDeps;
  /** Bot 平台差异（SIGLA-1814）：origin / 所有者会话凭据 / 前后台 / UUID。 */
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
  /** 社交频道（ADR-0237）：会话列表的第二条摘要流。 */
  readonly social: SocialRuntimeDeps;
}

const mobileRuntimeDeps: MobileRuntimeDeps = {
  portfolio: { infoClient },
  lending: {
    infoClient,
    // Earn 写离线预检（ADR-0187 决策 5），与 perps / spot 同一信号。
    isOnline: () => onlineManager.isOnline(),
    ...hyperliquidRealtime,
  },
  staking: { infoClient },
  referral: { infoClient },
  leaderboard: {},
  // Vault Account State 订多地址账户流：与交易页共用同一条 WS（SIGLA-985）。
  vaults: {
    infoClient,
    network: platformRuntime.network.getCurrentNetwork(),
    ...hyperliquidRealtime,
  },
  // 公共行情给宽限期：交易页 Perps↔Spot 切面会把 surface 整棵卸载再挂载，中间那一瞬零引用——
  // 按「归零即擦」会把几秒前刚看过的盘口/涨跌清成骨架。账户维度 feed 不在此列（见各 runtime）。
  perps: {
    infoClient,
    network: platformRuntime.network.getCurrentNetwork(),
    orderBookPreferences,
    publicFeedGraceMs: PUBLIC_FEED_GRACE_MS,
    // 下单离线预检（ADR-0187 决策 5）：设备侧链路状态取 netinfo 桥进的 `onlineManager`（SIGLA-714）。
    isOnline: () => onlineManager.isOnline(),
    ...hyperliquidRealtime,
  },
  spot: {
    infoClient,
    network: platformRuntime.network.getCurrentNetwork(),
    orderBookPreferences,
    publicFeedGraceMs: PUBLIC_FEED_GRACE_MS,
    // 下单离线预检（ADR-0187 决策 5），与 perps 同一信号。
    isOnline: () => onlineManager.isOnline(),
    ...hyperliquidRealtime,
  },
  outcome: {
    infoClient,
    network: platformRuntime.network.getCurrentNetwork(),
    orderBookPreferences,
    // 下单 / 平仓离线预检（ADR-0187 决策 5），与 perps / spot 同一信号。
    isOnline: () => onlineManager.isOnline(),
    ...hyperliquidRealtime,
  },
  // 充值到账检测订 HL 账本：与交易页共用同一条 WS（ADR-0155，web 同口径）；提现到账读 Arbitrum，
  // RPC 与合约地址取 networkConfig（ADR-0156）；充值来源 tx 的 receipt 读 Arbitrum / HyperEVM（ADR-0158）；
  // HyperEVM 提现到账扫 system tx（ADR-0159）。
  funds: {
    infoClient,
    arbitrum: platformRuntime.network,
    depositSourceChains: platformRuntime.network,
    hyperEvm: platformRuntime.network,
    ...hyperliquidRealtime,
  },
  users: { session: mobileUserSession },
  bot: mobileBotRuntime,
  executionTarget: mobileExecutionTargetRuntime,
  modelAccess: mobileModelAccessRuntime,
  connectors: mobileConnectorsRuntime,
  routines: mobileRoutinesRuntime,
  skills: mobileSkillsRuntime,
  tradeExecution: mobileTradeExecutionRuntime,
  strategy: mobileStrategyRuntime,
  // 社交频道与私信（ADR-0252，SIGLA-2135）：私信客户端 + 会话副本端口。
  social: mobileSocialRuntime,
};

const mobileRuntimeBinders: RuntimeBinders<MobileRuntimeDeps> = {
  portfolio: (deps) => bindRuntime(portfolioRuntimeSlot, createPortfolioRuntime(deps)),
  lending: (deps) => bindRuntime(lendingRuntimeSlot, createLendingRuntime(deps)),
  staking: (deps) => bindRuntime(stakingRuntimeSlot, createStakingRuntime(deps)),
  referral: (deps) => bindRuntime(referralRuntimeSlot, createReferralRuntime(deps)),
  leaderboard: (deps) => bindRuntime(leaderboardRuntimeSlot, createLeaderboardRuntime(deps)),
  vaults: (deps) => bindRuntime(vaultsRuntimeSlot, createVaultsRuntime(deps)),
  perps: (deps) => bindRuntime(perpsRuntimeSlot, createPerpsRuntime(deps)),
  spot: (deps) => bindRuntime(spotRuntimeSlot, createSpotRuntime(deps)),
  outcome: (deps) => bindRuntime(outcomeRuntimeSlot, createOutcomeRuntime(deps)),
  funds: (deps) => bindRuntime(fundsRuntimeSlot, createFundsRuntime(deps)),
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
};

function createMobileRuntimes() {
  return [...bindRuntimes(mobileRuntimeDeps, mobileRuntimeBinders), bindPlatformRuntime()];
}

/**
 * 原生壳的 HL 读 runtime composition root；各 context 只接收依赖，不自行创建 adapter。
 *
 * 九个 context 共用同一张 registry（`@sigla/runtime-registry`），故这里恒为**一层** provider：
 * 再加 context 只是往上面的 deps/binders 记录里加一行，`RootLayout` 的 JSX 预算不再被 DI 吃掉
 * （ADR-0135）。
 */
export function MobileRuntimeProvider({ children }: { readonly children?: ReactNode }) {
  return (
    <RuntimeRegistryProvider create={createMobileRuntimes}>{children}</RuntimeRegistryProvider>
  );
}
