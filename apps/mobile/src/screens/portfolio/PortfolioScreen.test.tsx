// Account 屏级主测（SIGLA-1060）—— 不 mock 本批 context 包根（ADR-0323 §5）：账户会话走 `TestAccountProvider`、
// funds 走 `TestFundsProvider`（Send / EVM ⇄ Core 两只写编排跑真 hook，HL info / exchange / HyperEVM 读 / 提交前闸
// 在 funds 的 io 替身上摆）；账户摘要聚合读（`useAccountSummarySource`）与余额行读（`usePortfolioBalances`）跑真 hook，
// 横跨的 perps / spot / outcome / vaults / staking / lending / portfolio 七个来源各绑 `/testing` fake runtime、摆 wire
// （见下方「账户摘要世界」）；屏内组件全部用真件；断言只看用户可见的外部行为（屏上文字、点按去向、调用的已发布通道）。
//
// 判据：
//   ① Header：Blockie + 短地址进 account-detail；复制按钮复制**完整**地址并有限时「已复制」反馈；
//      铃铛无红点；齿轮进 Preferences。
//   ② 三子 tab 点按切换：账户摘要价值区 → Portfolio、账户模式摘要 → Perps、资产列表 → Assets；
//      子 tab 挂在 Header（滚动容器之外）⇒ 恒吸顶。
//   ③ 账户摘要五态在 Portfolio / Perps 两个子视图都不回退（SIGLA-506 判据迁入）：loading / error /
//      unavailable 不出 `--` / `0.00%` / `$0.00` / 风险档假值；Retry 单飞；degraded 保留快照并区分
//      stale 与 partial。
//   ④ 区间档 24H / 7D / 30D / All，默认 30D。
//   ⑤ Allocation 与 Rewards / Account 导航区已删。
//   ⑥ 下拉刷新按子视图分通道：Portfolio / Perps = 账户摘要手势刷新，Assets = 余额手势刷新；
//      转圈受控于通道的手势生命周期。
//   ⑦ 身份未定（pending）出与就绪态同版式的骨架，不转圈。
//   ⑧ Portfolio 子视图（SIGLA-1062）：Account Value / PNL 指标切换对大数 / 徽标 / 曲线数据源与颜色的联动；
//      一个区间值同时驱动徽标、曲线、Performance 三行与两处区间名；Range PnL 分母不可用只出金额；
//      隐私遮罩金额、Max Drawdown 照常；history 切片三态。`summarizePortfolioHistory` 走**真投影**，
//      Performance 三行与 web PerformanceCard 同一份摘要、同一组门。
//   ⑨ Performance 区 14D Volume / Fees 行 + Volume History sheet（SIGLA-1063）：`useUserFees` 走真 hook + fake perps runtime（费率读口替身），两个投影走**真件**
//      （与 web 同一份 `projectUserFeeOverview` / `projectDailyUserVolumeHistory`）；首载 / 失败不出假 0；
//      14D Volume 行拉起 sheet，sheet 14 行、weighted Maker / Taker、无成交行弱化、脚注；隐私遮罩。
//   ⑩ Perps 子视图（SIGLA-1064）：账户卡三模式行集（Manual 照稿五行 + Perps Equity 大数；Unified / PM
//      照 glossary 口径、不出 Perps Equity）、风险档只认投影、隐私只遮金额、保证金切片不可用印
//      `Unavailable`；持仓 / 挂单复用 `PositionsOrdersPanel`（Account 宿主）、不随摘要读五态隐藏，
//      点市场名 = 选永续市场 + 跳 Trade tab。面板本身的行为归它自己的组件测试。
//   ⑪ Assets 子视图（SIGLA-1066）：表头照稿、行按投影顺序；`null` 印「—」不臆造 `$0.00`；点行拉起详情 sheet
//      （全称 / 估值 / 四行 / Contract 缩写可复制 + 限时 Copied；USDC = Native）；sheet 自读、资产消失说清楚；
//      隐私遮金额、Contract 不遮。行序 / 数值口径归 `projectPortfolioBalances` 单测。
//   ⑫ Send sheet（SIGLA-1067）：详情 Send 换成 Send sheet；真 `useCoreTokenSend`（HL 账本 / preTransferCheck /
//      `sendAsset` 在 io 替身）。覆盖：读源接线（token 元数据 / `spotHold ?? hold` / withdrawable / 刷新两份读）、
//      地址与数量校验文案、Max、制裁、提交中两态、成功 toast + 关 sheet、失败只给本地化摘要（不透传原文）、
//      Pre-Transfer Check 确认视图（复核地址 / 金额 / 费用、必勾、Back 作废）、USDC 才有 Perps / Spot 档、
//      读中 / 读失败 / 元数据缺失三态。
//   ⑬ EVM ⇄ Core sheet（SIGLA-1068）：详情 EVM ⇄ Core（accent）按入口闸置灰 / 说明（未链接 / 元数据 / gas 余额，
//      与 web 余额行同文案）、可用时换成划转 sheet；真 `useCoreEvmTransfer`（HyperEVM 读 / 提交前闸 / `sendAsset`
//      在 io 替身，Flow 相位经真 store 推）。覆盖：读源接线（资产 / Core 可用额 / HYPE gas / 读 & 刷 spot）、方向切换
//      （清金额、重置、按新方向报 gas）、两侧余额、数量与 gas 错误文案、提交态（阶段 / 置灰 / 锁定输入）、
//      成功回执（提交时金额 / 路线 / tx）+ Done / New transfer、闸挡下 / 失败 / 结果未知、关 sheet 后 toast。
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { QueryClient } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import {
  coreEvmTransferFlowKey,
  coreEvmTransferFlowStore,
  createCoreEvmTransferAsset,
  createTestFundsIo,
  createTestFundsRuntime,
  resetFundsStores,
  TestFundsProvider,
  type TestFundsIoOptions,
} from "@sigla/funds/testing";
import { lendingRuntimeSlot } from "@sigla/lending";
import { createTestLendingRuntime } from "@sigla/lending/testing";
import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { perpsRuntimeSlot, useActiveCoin } from "@sigla/perps";
import {
  AccountSummary,
  createTestPerpsRuntime,
  type TestPerpsRuntime,
  type TestPerpsRuntimeOptions,
} from "@sigla/perps/testing";
import {
  portfolioRuntimeSlot,
  type PortfolioHistoryRange,
  type PortfolioHistorySnapshot,
} from "@sigla/portfolio";
import {
  createTestPortfolioRuntime,
  type TestPortfolioRuntimeOptions,
} from "@sigla/portfolio/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address, MarketDataDemand } from "@sigla/shared-kernel";
import {
  connectionTerminatedError,
  FakeSubscriptionClient,
  resubscribeTimeoutError,
} from "@sigla/shared-kernel/testing";
import {
  spotRuntimeSlot,
  type SpotAssetCtx,
  type SpotBalanceFields,
  type SpotMarketFields,
  type SpotTokenMetadata,
} from "@sigla/spot";
import type { SpotAccountStateFields } from "@sigla/spot/server";
import { createTestSpotRuntime, type TestSpotRuntime } from "@sigla/spot/testing";
import { stakingRuntimeSlot } from "@sigla/staking";
import { createTestStakingRuntime } from "@sigla/staking/testing";
import { setHideBalances } from "@sigla/trade-settings";
import { vaultsRuntimeSlot } from "@sigla/vaults";
import { createTestVaultsRuntime, type TestVaultsRead } from "@sigla/vaults/testing";

import { queryVisible } from "../../../__mocks__/swipePagerVisibility";
import { platformRuntime } from "../../boot/platformRuntime";
// 断言对着 dark 档（store 未 hydrate 时 resolved 即 dark）。
import { darkPalette } from "../../platform/theme/palette";
import { nativeSheetFake, refreshControlOf } from "../../ui/testing";
import { PortfolioScreen } from "./PortfolioScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: false });

const ADDRESS = "0x1111111111111111111111111111111111112222" as Address;

/** perps 用户费率 DTO（`.` 门不导出 DTO 类型，取 fake runtime 摆设的同一形状）。 */
type UserFees = NonNullable<TestPerpsRuntimeOptions["userFees"]>;

const mocks = vi.hoisted(() => ({
  identity: { status: "authenticated", address: undefined as string | undefined },
  push: vi.fn(),
  navigate: vi.fn(),
  setStringAsync: vi.fn(async () => true),
  /** 屏级需求（`ScreenDemandBoundary` 替身经真 `ScreenDemandContext` 下发）。 */
  demand: undefined as MarketDataDemand | undefined,
  /** perps 费率读口（fake runtime 的 `info.getUserFees`）：真 `useUserFees` 经它取数。 */
  getUserFees: vi.fn((_address: Address): Promise<UserFees> => new Promise(() => undefined)),
  // ── Send sheet（SIGLA-1067）──
  masterWallet: { address: "0x1111111111111111111111111111111111112222" } as {
    address: string;
  } | null,
  accountMode: "default" as string | undefined,
  withdrawable: "40",
  // spot 写后回读的断言口：fake runtime 的 `accountFeed.refresh` 被 spy 到这里（见 `createSpotRuntime`）。
  refreshSpotAccount: vi.fn(async (_address: unknown) => {}),
  notify: vi.fn(),
}));

vi.mock("../../platform/users/profileCapability", () => ({
  isProfileCapabilityAvailable: () => false,
}));
vi.mock("react-native", () => ({
  // 真 `Sheet`（ADR-0233）呈现前收键盘、按平台给底色。
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));
// Skeleton 读系统减弱动效（SIGLA-695），真 reanimated 在 jsdom 下 import 即炸 → 走替身 kit。
vi.mock("react-native-pager-view", async () =>
  (await import("../../../__mocks__/pagerViewMock")).createPagerViewMock(),
);
vi.mock("react-native-reanimated", async () =>
  (await import("../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: "SafeAreaView",
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("@lingui/react", () => {
  // 占位符按 descriptor.values 插值（同 InternalTransferSheet 测试），带值文案才断言得到真实数字。
  const translate = (
    descriptor: { message?: string; id?: string; values?: Record<string, unknown> } | string,
  ) => {
    if (typeof descriptor === "string") return descriptor;
    const message = descriptor.message ?? descriptor.id ?? "";
    return message.replace(/\{(\w+)\}/g, (_, key: string) =>
      String(descriptor.values?.[key] ?? `{${key}}`),
    );
  };
  return { useLingui: () => ({ _: translate, i18n: { locale: "en-US", _: translate } }) };
});
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({}),
  useRouter: () => ({ push: mocks.push, navigate: mocks.navigate, back: vi.fn() }),
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: mocks.setStringAsync }));

// ── 壳横切 / 视觉原语替身（屏内 screens/portfolio 组件全部真件）──
// `src/ui` 门捎带 FlashList / 原生 sheet 子树，最小 react-native 替身接不住（同 AccountModeSummaryCard 测试）；
// 原语自己的行为各有单测，这里只看屏把什么喂给了它们。
vi.mock("../../platform/auth/readIdentityContext", () => ({
  useReadIdentity: () => mocks.identity,
}));
// 边界本身（焦点 / 前后台 / sheet 遮挡）归它自己的单测；这里经真 `ScreenDemandContext` 下发用例摆的需求。
vi.mock("../../platform/navigation/ScreenDemandBoundary", async () => {
  const { ScreenDemandContext } = await vi.importActual<
    typeof import("../../platform/navigation/screenDemandContext")
  >("../../platform/navigation/screenDemandContext");
  return {
    ScreenDemandBoundary: ({ children }: { children: ReactNode }) =>
      mocks.demand === undefined
        ? children
        : createElement(ScreenDemandContext.Provider, { value: mocks.demand }, children),
  };
});
vi.mock("../../platform/navigation/TabBarSpacer", () => ({ TabBarSpacer: "TabBarSpacer" }));
vi.mock("../../platform/feedback/feedback", () => ({
  notify: mocks.notify,
  connectFeedbackSheetGate: () => undefined,
}));
vi.mock("../../platform/theme/ThemeScope", () => ({
  ThemeScope: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../ui", async () => {
  const { Button } = await vi.importActual<typeof import("../../ui")>(
    "../../ui/primitives/button/Button",
  );
  const { Row } = await vi.importActual<typeof import("../../ui")>("../../ui/primitives/row/Row");
  const { Skeleton, SkeletonBlocks } = await vi.importActual<typeof import("../../ui")>(
    "../../ui/primitives/skeleton/Skeleton",
  );
  const { skeletonSlotKeys } = await vi.importActual<typeof import("../../ui")>(
    "../../ui/primitives/skeleton/skeletonSlotKeys",
  );
  const { Tag } = await vi.importActual<typeof import("../../ui")>("../../ui/primitives/tag/Tag");
  const { useCopy } = await vi.importActual<typeof import("../../ui")>(
    "../../ui/infra/use-copy/useCopy",
  );
  return {
    Icon: "Ionicons",
    Screen: "Screen",
    // tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）
    ...(await vi.importActual<typeof import("../../ui/foundation/toneClass")>(
      "../../ui/foundation/toneClass",
    )),
    ...(await vi.importActual<typeof import("../../ui/trading/signed-text/SignedText")>(
      "../../ui/trading/signed-text/SignedText",
    )),
    ...(await vi.importActual("../../ui/primitives/field-error/FieldError")),
    ...(await vi.importActual("../../ui/patterns/loading-panel/LoadingPanel")),
    ...(await vi.importActual("../../ui/patterns/state-panel/StatePanel")),
    ...(await vi.importActual("../../ui/patterns/error-card/ErrorCard")),
    ...(await vi.importActual("../../ui/patterns/degraded-notice/DegradedNotice")),
    ...(await vi.importActual("../../ui/primitives/icon-hero/IconHero")),
    ...(await vi.importActual("../../ui/patterns/callout/Callout")),
    SkeletonList: (await import("../../ui/testing")).SkeletonListFake,
    Spinner: "Spinner",
    ...(await vi.importActual("../../ui/infra/sheet/nativeSheetMetrics")),
    ...(await vi.importActual("../../ui/foundation/radius")),
    // 资产详情 / 资金流程 sheet 由 Assets 列表自持：真 `Sheet` + `nativeSheetFake`（ADR-0233）。
    ...(await vi.importActual("../../ui/infra/sheet/Sheet")),
    ...(await vi.importActual("../../ui/infra/sheet/useSheet")),
    ...(await vi.importActual("../../ui/infra/sheet/useSheetBodyAlive")),
    // 功能自持原生 sheet 用真件（原生库走 nativeSheetFake）：Volume History / 账户摘要释义（SIGLA-1917）。
    ...(await vi.importActual("../../ui/infra/sheet/SheetScrollView")),
    AreaCurve: "AreaCurve",
    Blockie: "Blockie",
    Button,
    Card: "Card",
    Checkbox: "Checkbox",
    Chip: ({ children, ...props }: { children: ReactNode }) =>
      createElement("Chip", props, createElement("Text", null, children)),
    Coin: "Coin",
    IconButton: "IconButton",
    InfoSheet: "InfoSheet",
    LineTabs: "LineTabs",
    PullRefreshControl: "PullRefreshControl",
    Row,
    Segmented: "Segmented",
    SheetHeader: ({ title, titleTestID }: { title: string; titleTestID?: string }) =>
      createElement("Text", { testID: titleTestID }, title),
    Input: "Input",
    Skeleton,
    SkeletonBlocks,
    skeletonSlotKeys,
    Tag,
    useCopy,
    // 横滑两件用真件（SIGLA-1097）：选中 ±1 同时在场、非选中页退出 a11y 树是断言要过滤的真实形状。
    ...(await vi.importActual("../../ui/infra/swipe-pager/SwipePager")),
    ...(await vi.importActual("../../ui/infra/swipe-pager/useSwipeTabsPager")),
  };
});
vi.mock("../../ui/primitives/card/Card", () => ({ Card: "Card" }));
vi.mock("../funding/internal-transfer/InternalTransferSheet", () => ({
  InternalTransferSheet: "InternalTransferSheet",
}));
// 登录入口走账户门的公开契约（ADR-0233，SIGLA-1909）：这里只验「点了 = 请求登录」。
const accountGate = vi.hoisted(() => ({
  requestLogin: vi.fn(() => Promise.resolve({ status: "cancelled" as const })),
}));
vi.mock("../../platform/trading-write-intent/accountGate", () => ({
  useAccountGate: () => ({ requestLogin: accountGate.requestLogin, requestTradingAccess: vi.fn() }),
}));
// 顶部两块提醒（备份失败 / 入金引导）各有自己的单测；这里只钉挂载位置。
vi.mock("./header/AccountTopNotices", () => ({ AccountTopNotices: "AccountTopNotices" }));
// 持仓 / 挂单面板是 Trade 屏的成品组件（自带 perps / account / 账户活动读与全部动作 sheet），
// 行为归 `PositionsOrdersPanel.test.tsx`；屏测只看 Account 把它以什么参数嵌进来。
vi.mock("../trade/positions/PositionsOrdersPanel", () => ({
  PositionsOrdersPanel: "PositionsOrdersPanel",
}));

// ── userFees 夹具（SIGLA-1063）──
// 拉取时刻 2026-10-06 12:00 UTC ⇒ 「今天」= 10-06（未结束，必须被切掉）；完整日 10-05 … 09-22 共 14 天，
// 09-21 是第 15 天（也必须被切掉）。weighted taker 每天 1000、10-05 另有 maker 250.5、09-30 自己零成交：
// 14D = 13 × 1000 + 250.5 = 13,250.5 ⇒ `$13.3K`。今天 / 第 15 天放大数，漏切就会穿帮。
const FEES_FETCHED_AT = Date.UTC(2026, 9, 6, 12);
const DAILY_USER_VLM = Array.from({ length: 16 }, (_unused, i) => {
  const date = new Date(Date.UTC(2026, 9, 6 - i)).toISOString().slice(0, 10);
  const isToday = i === 0;
  const isFifteenthDay = i === 15;
  return {
    date,
    exchange: i === 1 ? "4836245.65" : "8051109.84",
    userAdd: date === "2026-10-05" ? "250.5" : "0",
    userCross: isToday || isFifteenthDay ? "9999999" : date === "2026-09-30" ? "0" : "1000",
  };
});

/** HL `userFees` 应答（`dailyUserVlm` 按 UTC 日新→旧）；读时刻由假 Date 钉在 `FEES_FETCHED_AT`。 */
const USER_FEES: UserFees = {
  takerRate: "0.00045",
  makerRate: "0.00015",
  dailyUserVlm: DAILY_USER_VLM,
} as UserFees;

/** 费率读口应答一次成功（之后同样成功）。 */
function feesResolve(): void {
  mocks.getUserFees.mockImplementation(() => Promise.resolve(USER_FEES));
}

/** 真 HL 形状的窗口快照：两条序列逐下标对齐（Max Drawdown 的 running-peak 按下标取 account value）。 */
function windowSnapshot(
  range: PortfolioHistoryRange,
  accountValues: ReadonlyArray<string>,
  pnls: ReadonlyArray<string>,
  volumeUsdc: string,
): PortfolioHistorySnapshot {
  return {
    range,
    accountValueHistory: accountValues.map((value, i) => ({ timestamp: i + 1, value })),
    pnlHistory: pnls.map((value, i) => ({ timestamp: i + 1, value })),
    volumeUsdc,
  };
}

// 逐档各异，便于断言「区间切换同时更新四处」。HL 每窗口 pnlHistory 首点恒 0.0（mainnet 实测）。
//   day     ：+1.00 / 起点 300 ⇒ +0.33%；DD 0
//   week    ：-1.234 / 起点 290 ⇒ -0.43%；DD 1.234/290 ⇒ 0.43%
//   month   ：+12.5 / 起点 250 ⇒ +5.00%；DD (20-12.5)/270 ⇒ 2.78%
//   allTime ：+58.2 / 起点 0 ⇒ 百分比未知（只出金额）；DD 0（峰值账户价值为 0 的点不计）
const HISTORY: ReadonlyArray<PortfolioHistorySnapshot> = [
  windowSnapshot("day", ["300", "301"], ["0", "1"], "62300"),
  windowSnapshot("week", ["290", "289"], ["0", "-1.234"], "436000"),
  windowSnapshot("month", ["250", "270", "262.5"], ["0", "20", "12.5"], "1870000.5"),
  windowSnapshot("allTime", ["0", "300"], ["0", "58.2"], "4310000"),
];

/** `/info portfolio` 应答 wire。 */
type HistoryWire = Exclude<
  TestPortfolioRuntimeOptions["history"],
  undefined | ((user: Address) => unknown)
>;

/** `/info portfolio` wire（`[range, { accountValueHistory, pnlHistory, vlm }]`），由上面的窗口快照反编。 */
function historyWire(snapshots: ReadonlyArray<PortfolioHistorySnapshot>): HistoryWire {
  return snapshots.map(
    (snapshot) =>
      [
        snapshot.range,
        {
          accountValueHistory: snapshot.accountValueHistory.map(
            (p) => [p.timestamp, p.value] as const,
          ),
          pnlHistory: snapshot.pnlHistory.map((p) => [p.timestamp, p.value] as const),
          vlm: snapshot.volumeUsdc,
        },
      ] as const,
  );
}

// ── 账户摘要世界：真 `useAccountSummarySource` 的七个来源各摆 wire ──
// 账户模式 = `mocks.accountMode`（account `userAbstraction` 替身）；Trading Equity 按模式由 spot 余额（统一 / PM 的
// Portfolio Value、Manual 的 Spot Equity）+ perps 全 DEX 持仓帧（`allDexsClearinghouseState`）投影；下单额度两行 =
// perps 账户摘要；Total Equity 另加 Vault 权益（vaults）/ Earn（spot 借贷账户）/ Staking；账户价值历史 = portfolio
// `/info portfolio`。outcome 估值要实时 ctx + mids 帧到齐才算可用（`summary.outcomeLive`）。
interface ClearinghouseSeed {
  readonly accountValue: string;
  /** cross 名义持仓（杠杆分子）。 */
  readonly notional: string;
  readonly maintenance: string;
  readonly unrealizedPnl: string;
}

/** 主 DEX 一份 clearinghouse wire：cross 账户价值 = 账户价值，单个 ETH cross 仓带上未实现盈亏。 */
function clearinghouseWire(seed: ClearinghouseSeed): readonly [string, unknown] {
  const margin = {
    accountValue: seed.accountValue,
    totalNtlPos: seed.notional,
    totalRawUsd: "0",
    totalMarginUsed: "8.35",
  };
  return [
    "",
    {
      marginSummary: margin,
      crossMarginSummary: margin,
      crossMaintenanceMarginUsed: seed.maintenance,
      withdrawable: "0",
      assetPositions: [
        {
          type: "oneWay",
          position: {
            coin: "ETH",
            szi: "0.1",
            leverage: { type: "cross", value: 20 },
            entryPx: "2000",
            positionValue: seed.notional,
            unrealizedPnl: seed.unrealizedPnl,
            returnOnEquity: "0",
            liquidationPx: null,
            marginUsed: "8.35",
            maxLeverage: 25,
            cumFunding: { allTime: "0", sinceOpen: "0", sinceChange: "0" },
          },
        },
      ],
      time: 1,
    },
  ];
}

/** 统一账户（缺省世界）：Portfolio Value = spot USDC 308.35；PMM 7.70 / 308.35 ⇒ 2.50%；246.68 / 308.35 ⇒ 0.80×。 */
const UNIFIED_CLEARINGHOUSE: ClearinghouseSeed = {
  accountValue: "308.35",
  notional: "246.68",
  maintenance: "7.70",
  unrealizedPnl: "26.08",
};
/** Manual：Spot Equity 40（spot USDC）+ Perps Equity 60；MM 5.4 / 60 ⇒ 9.00%；90 / 60 ⇒ 1.50×；Balance = 60 − 2。 */
const MANUAL_CLEARINGHOUSE: ClearinghouseSeed = {
  accountValue: "60",
  notional: "90",
  maintenance: "5.4",
  unrealizedPnl: "2",
};
/** Portfolio Margin：Portfolio Value = spot USDC 1000；PMM 12；2250 / 1000 ⇒ 2.25×（比率 / 借贷占用来自 spot 账户帧）。 */
const PORTFOLIO_MARGIN_CLEARINGHOUSE: ClearinghouseSeed = {
  accountValue: "1000",
  notional: "2250",
  maintenance: "12",
  unrealizedPnl: "-3.5",
};

function usdcBalance(total: string, hold = "0"): SpotBalanceFields {
  return { coin: "USDC", token: 0, total, hold, entryNtl: "0" };
}

const summary = {
  clearinghouse: UNIFIED_CLEARINGHOUSE,
  /** perps 账户摘要（下单额度两行）：Available Margin = 账户价值 − 已用保证金。 */
  perpsAccount: { accountValue: "308.35", marginUsed: "8.35" },
  history: historyWire(HISTORY) as HistoryWire | Error | "pending",
  vaults: [] as TestVaultsRead<[]>,
  /** outcome 实时 ctx + mids 是否到帧（未到 ⇒ Portfolio Value 不可估，单值缺席）。 */
  outcomeLive: true,
  /** 依次消费的账户模式应答（耗尽后按 `mocks.accountMode` 作答）。 */
  modeAnswers: [] as Array<"error" | "pending">,
  modeCalls: 0,
  /** `/info portfolio` 读口（真 `usePortfolioHistory` 经它取数）：调用次数 = 历史切片被（重）读几次。 */
  historyReads: vi.fn<(user: Address) => Promise<HistoryWire>>(),
};

/** 缺省世界 = 统一账户全就绪（Total Equity 308.35 = Trading 308.35 + Vault 0 + Earn 0 + Staking 0）。 */
function unifiedWorld() {
  mocks.accountMode = "unifiedAccount";
  spot.balances = [usdcBalance("308.35")];
  spot.accountState = {};
  summary.clearinghouse = UNIFIED_CLEARINGHOUSE;
}

function manualWorld(clearinghouse: Partial<ClearinghouseSeed> = {}) {
  mocks.accountMode = "default";
  spot.balances = [usdcBalance("40")];
  summary.clearinghouse = { ...MANUAL_CLEARINGHOUSE, ...clearinghouse };
}

function portfolioMarginWorld() {
  mocks.accountMode = "portfolioMargin";
  spot.balances = [usdcBalance("1000")];
  spot.accountState = { portfolioMarginRatio: "0.12", tokenToPortfolioBorrowRatio: [[0, "0.4"]] };
  summary.clearinghouse = PORTFOLIO_MARGIN_CLEARINGHOUSE;
}

/**
 * 把整份读驱到「无快照」三态：loading = 账户模式读不落地；error = 模式读失败（Retry 重取）；
 * unavailable = 屏级需求只要展示、不要数据（模式读不发起也不算失败——无 read identity 之外唯一走到这一支的输入）。
 */
function arrangeSummaryRead(kind: "loading" | "error" | "unavailable") {
  mocks.accountMode = kind === "loading" ? undefined : "unifiedAccount";
  summary.modeAnswers = kind === "error" ? ["error"] : [];
  mocks.demand = kind === "unavailable" ? { display: true, data: false } : undefined;
}

// ── Assets 余额行世界：真 `usePortfolioBalances` 从 spot 账户帧 + 元数据 + 市场 ctx 投影 ──
//   HYPE：12.5（hold 2.5）× mark 40 = $500；成本 450 ⇒ +$50.00 (+11.1%)；元数据收录（全称 / Contract）
//   USDC：100（hold 20）= $100；perps 抵押币无成本口径 ⇒ PNL「—」；Contract = Native
//   PURR：1,000 × mark 0.09 = $90；成本 100 ⇒ -$10.00 (-10.0%)；元数据未收录 ⇒ Contract「—」
//   GHOST：3，无市场估不出值 ⇒ 估值 / PNL「—」
const ASSET_BALANCES = {
  HYPE: { coin: "HYPE", token: 150, total: "12.5", hold: "2.5", entryNtl: "450" },
  USDC: usdcBalance("100", "20"),
  PURR: { coin: "PURR", token: 1, total: "1000", hold: "0", entryNtl: "100" },
  GHOST: { coin: "GHOST", token: 9, total: "3", hold: "0", entryNtl: "0" },
} satisfies Record<string, SpotBalanceFields>;

const ASSET_TOKENS: SpotTokenFixture[] = [
  {
    name: "USDC",
    index: 0,
    tokenId: "0x6d1e7cde53ba9467b783cb7c530ce054",
    weiDecimals: 8,
    isHyperEvmNative: false,
    evmContract: null,
  },
  {
    name: "HYPE",
    fullName: "Hyperliquid",
    index: 150,
    tokenId: "0x0d01dc56dcaaca66ad901c959b4011ec",
    weiDecimals: 8,
    isHyperEvmNative: true,
    evmContract: null,
  },
];

function spotMarket(name: string, tokenIdx: number, assetIndex: number): SpotMarketFields {
  return {
    name,
    tokenIdx,
    assetIndex,
    wsCoin: `@${assetIndex}`,
    szDecimals: 2,
    quote: "USDC",
    quoteTokenIdx: 0,
    tokenId: `0x${String(tokenIdx).padStart(32, "0")}`,
    isCanonical: false,
    isStrict: true,
  };
}

function markCtx(coin: string, markPx: string): SpotAssetCtx {
  return { coin, markPx, prevDayPx: markPx, dayNtlVlm: "0", midPx: markPx, circulatingSupply: "0" };
}

/** 余额行世界：HYPE / PURR 有市场可估值，四个余额缺省全在（用例可改 `spot.balances` 取子集）。 */
function assetsWorld() {
  spot.tokens = ASSET_TOKENS;
  spot.markets = [spotMarket("HYPE", 150, 107), spotMarket("PURR", 1, 5)];
  spot.assetCtxs = [markCtx("@107", "40"), markCtx("@5", "0.09")];
  spot.balances = [
    ASSET_BALANCES.HYPE,
    ASSET_BALANCES.USDC,
    ASSET_BALANCES.PURR,
    ASSET_BALANCES.GHOST,
  ];
}

// 子视图是横滑 pager 的页（SIGLA-1097）：选中 ±1 同时在场，查询一律只看可见页（与读屏 / agent-device 同一棵树）。
function byTestId(container: TestInstance, testID: string): TestInstance | undefined {
  return queryVisible(container, (element) => element.props.testID === testID)[0];
}

/** 当前选中的那一页（下拉刷新控件每页一份，取值器要求容器里只有一份）。 */
function visiblePage(container: TestInstance): TestInstance {
  const [page] = queryVisible(
    container,
    (element) =>
      typeof element.props.testID === "string" &&
      element.props.testID.startsWith("portfolio-page-"),
  );
  if (page === undefined) throw new Error("Missing visible portfolio page");
  return page;
}

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const match = byTestId(container, testID);
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function has(container: TestInstance, type: string): boolean {
  return container.queryAll((element) => element.type === type).length > 0;
}

/** 账户摘要状态块里按 alert 播报的那句（testID 挂块根，播报句是其中的 Text）。 */
function alertTextIn(container: TestInstance, testID: string): string | undefined {
  const alert = getByTestId(container, testID).queryAll(
    (element) => element.type === "Text" && element.props.accessibilityRole === "alert",
  )[0];
  return alert === undefined ? undefined : String(alert.props.children);
}

/** 账户摘要的重试按钮（error / degraded 两种状态块各派生一颗）。 */
function retryButtons(container: TestInstance): TestInstance[] {
  return container.queryAll(
    (element) => element.props.accessibilityLabel === "Retry loading account summary",
  );
}

function texts(container: TestInstance): string[] {
  return queryVisible(
    container,
    (element) => element.type === "Text" && typeof element.props.children === "string",
  ).map((element) => String(element.props.children));
}

function subTabs(container: TestInstance): TestInstance {
  return getByTestId(container, "portfolio-subtab");
}

async function selectSubTab(container: TestInstance, tab: "portfolio" | "perps" | "assets") {
  await act(async () => subTabs(container).props.onChange(tab));
}

/** loading / error / unavailable 三态绝不许出现的旧 fallback 字面量。 */
function expectNoFinancialFallback(container: TestInstance) {
  const visible = texts(container);
  for (const banned of ["--", "0.00%", "$0.00", "Low risk", "Normal risk", "High risk"]) {
    expect(visible).not.toContain(banned);
  }
  expect(byTestId(container, "portfolio-account-value")).toBeUndefined();
  expect(byTestId(container, "portfolio-account-summary-title")).toBeUndefined();
}

// Assets 列表自持的两只原生 sheet（ADR-0233）：资产详情 → 关闭完成后接续资金流程（Send / EVM ⇄ Core）。
const DETAIL_SHEET = "portfolio-asset-detail-native-sheet";
const FLOW_SHEET = "portfolio-asset-flow-native-sheet";

/** 屏内树里的原生 sheet 宿主节点（替身）：body 只在呈现期间挂载。每次读都重新查，拿到当前帧。 */
function nativeSheetNode(container: TestInstance, testID: string): TestInstance {
  const node = container.queryAll(
    (element) => element.type === "TrueSheet" && element.props.testID === testID,
  )[0];
  if (node === undefined) throw new Error(`原生 sheet ${testID} 未挂载`);
  return node;
}

/** 让 sheet 的呈现 / 关闭接续（替身 autoSettle 走 microtask）跑完。 */
async function settleSheets() {
  for (let i = 0; i < 4; i += 1) await act(async () => undefined);
}

/** 正在呈现的 sheet：`container` 是它的宿主节点，`unmount` = 用户下拉关闭。 */
function sheetHandle(screen: TestInstance, testID: string) {
  if (!nativeSheetFake.sheet(testID).mounted) throw new Error(`sheet ${testID} 未拉起`);
  return {
    get container() {
      return nativeSheetNode(screen, testID);
    },
    unmount: () => nativeSheetFake.sheet(testID).userDismiss(),
  };
}

// ── Spot 读：真 hook + fake runtime（ADR-0323 §5，不再替身 `@sigla/spot`）──
// 每次渲染按 `spot` 夹具新建 runtime 与 QueryClient：元数据 / 余额快照 / 账户读态从这里摆。
// gas 三态由真 `useHyperEvmGasBalanceState` 推出：元数据里的 HyperEVM gas token（`isHyperEvmNative`，即 HYPE）
// + 账户快照里它的 spot 可用额；没有 gas token 或从未拿到快照且读失败 = unavailable，快照未到 = loading。
type SpotTokenFixture = Omit<SpotTokenMetadata, "displayName" | "szDecimals">;
const spot = {
  tokens: [] as SpotTokenFixture[],
  balances: [] as SpotBalanceFields[],
  /** ready = 快照落地；pending = 首读永不落地（读中）；error = 首读即失败（判错门见 `accountReadsFail`）。 */
  account: "ready" as "ready" | "pending" | "error",
  /** 账户帧里余额之外的字段（PM 比率 / 借贷占用）。 */
  accountState: {} as Partial<Omit<SpotAccountStateFields, "balances">>,
  /** 估值用的 spot 市场与 ctx 帧（余额行估值 / Portfolio Value 的非 USDC 分量）。 */
  markets: [] as SpotMarketFields[],
  assetCtxs: [] as SpotAssetCtx[],
};
let spotRuntime: TestSpotRuntime | undefined;
let spotQueryClient: QueryClient | undefined;
/** 未被 spy 的真回读：只给 `accountReadsFail` 驱动失败计数用，不计入 `mocks.refreshSpotAccount`。 */
let driveAccountRead: (address: Address) => Promise<void> = async () => undefined;

function createSpotRuntime(): TestSpotRuntime {
  // Earn Balance 读 HL 借贷账户（`borrowLendUserState`）：缺省「无任何借贷头寸」，不是读失败。
  const noLending = () => ({ tokenToState: [], health: "healthy", healthFactor: null });
  const runtime = createTestSpotRuntime({
    tokens: spot.tokens.map((token) => ({ displayName: token.name, szDecimals: 2, ...token })),
    markets: spot.markets,
    ...(spot.assetCtxs.length > 0 ? { assetCtxs: spot.assetCtxs } : {}),
    ...(spot.account === "ready"
      ? { balances: spot.balances, accountState: spot.accountState }
      : spot.account === "error"
        ? { accountError: new Error("spot state unavailable") }
        : {}),
    info: {
      borrowLendUserState: noLending,
      ...(spot.account === "pending"
        ? { spotClearinghouseState: () => new Promise<never>(() => undefined) }
        : {}),
    },
  });
  const feed = runtime.accountFeed;
  driveAccountRead = feed.refresh.bind(feed);
  vi.spyOn(feed, "refresh").mockImplementation(mocks.refreshSpotAccount);
  spotRuntime = runtime;
  return runtime;
}

function requireSpotRuntime(): TestSpotRuntime {
  if (spotRuntime === undefined) throw new Error("spot runtime 未创建");
  return spotRuntime;
}

/** 让 fake runtime 的元数据（React Query）/ 账户快照（rAF 合帧）落地。 */
async function settleSpotReads() {
  for (let i = 0; i < 5; i += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
}

/** 渲染并等费率读（React Query）落地：14D Volume / Fees 行的断言用。 */
async function renderWithFees() {
  const renderer = await renderScreen();
  await settleSpotReads();
  return renderer;
}

/**
 * 账户读此后一律失败，并直接驱动回读到判错门（原语默认连续第 3 次失败才对外 `isError`），不等退避计时。
 * 已有快照时快照保留（gas 照旧就绪），只翻 `isError`；从未有快照时 gas 三态落 unavailable。
 */
async function accountReadsFail() {
  const runtime = requireSpotRuntime();
  const address = mocks.masterWallet?.address as Address;
  runtime.account.getSpotAccountState = () => Promise.reject(new Error("spot state unavailable"));
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await driveAccountRead(address).catch(() => undefined);
    });
  }
  await settleSpotReads();
}

/** 账户帧推一份新余额（回读落到新的账户快照），已在场的组件跟着重渲。 */
async function pushSpotBalances(balances: ReadonlyArray<SpotBalanceFields>) {
  const runtime = requireSpotRuntime();
  const address = (mocks.masterWallet?.address ?? ADDRESS) as Address;
  runtime.account.getSpotAccountState = () =>
    Promise.resolve({ tokenToPortfolioBorrowRatio: [], ...spot.accountState, balances });
  await act(async () => {
    await driveAccountRead(address);
  });
  await settleSpotReads();
}

/** 元数据重拉后不再收录 HyperEVM gas token ⇒ gas 余额读不到（unavailable），已在场的组件跟着重渲。 */
async function gasTokenDelisted() {
  const runtime = requireSpotRuntime();
  const tokens = spot.tokens
    .filter((token) => !token.isHyperEvmNative)
    .map((token) => ({ displayName: token.name, szDecimals: 2, ...token }));
  runtime.info.getSpotMetadataDto = () => Promise.resolve({ markets: [], tokens });
  await act(async () => {
    await spotQueryClient?.refetchQueries();
  });
  await settleSpotReads();
}

// ── Perps：真 hook 跑在 fake perps runtime 上 ──
// 费率读口换成 `mocks.getUserFees`（真 `useUserFees` 经它取数）；账户摘要摆一份真 `AccountSummary`（Send sheet 的
// perps withdrawable）；写后回读的 perps 腿落在摘要 feed 的 `refreshAll` 上，挂探针断言接线。
let refreshPerpsSummary: ReturnType<typeof vi.spyOn> | undefined;
let currentPerpsRuntime: TestPerpsRuntime | undefined;

function perpsRuntime(): TestPerpsRuntime {
  if (currentPerpsRuntime === undefined) throw new Error("perps runtime 未创建");
  return currentPerpsRuntime;
}

function createPerpsRuntime(): TestPerpsRuntime {
  const runtime = createTestPerpsRuntime({
    // 主 DEX 抵押 = USDC（token 0）：账户风险按 collateral 估值，没有 multiverse 就不投影。
    markets: [{ coin: "ETH" }],
    address: ADDRESS,
    clearinghouseStates: [clearinghouseWire(summary.clearinghouse)],
    accountSummary: new AccountSummary({
      address: (mocks.masterWallet?.address ?? ADDRESS) as Address,
      accountValue: summary.perpsAccount.accountValue,
      totalMarginUsed: summary.perpsAccount.marginUsed,
      withdrawable: mocks.withdrawable,
      positions: [],
    }),
  });
  runtime.info.getUserFees = (address) => mocks.getUserFees(address);
  refreshPerpsSummary = vi.spyOn(runtime.account.summary, "refreshAll");
  currentPerpsRuntime = runtime;
  return runtime;
}

/** 当前活跃 perp 市场（真 `useActiveCoin`，perps 全局 store）：挂一只探针读出来。 */
function readActivePerpCoin(): string | null {
  let coin: string | null = null;
  function Probe() {
    coin = useActiveCoin();
    return null;
  }
  const probe = createRoot();
  act(() => probe.render(<Probe />));
  act(() => probe.unmount());
  return coin;
}

// ── Funds I/O：真 `useCoreTokenSend` / `useCoreEvmTransfer` 跑在 funds 测试 runtime 的 io 替身上 ──
// 每次渲染按 `funds` 夹具新建 runtime：HL info（账本 / 子账户 / preTransferCheck）、exchange 写口、HyperEVM 读、
// 提交前闸与 Unit 引用读从这里摆；未摆的写口一调即拒（见 `createTestFundsRuntime`）。
const funds = {
  io: {} as TestFundsIoOptions,
  /** 写口工厂本身抛错（拿不到 exchange）：模拟「提交本身抛错、拿不到任何结果」。 */
  exchangeFactoryThrows: false,
};

function createFundsRuntime() {
  const runtime = createTestFundsRuntime({ io: funds.io });
  const io = createTestFundsIo(funds.io);
  const createExchange = io.createExchange;
  return {
    ...runtime,
    io: {
      ...io,
      createExchange: (...args: Parameters<typeof createExchange>) => {
        if (funds.exchangeFactoryThrows) throw new Error("exchange unavailable");
        return createExchange(...args);
      },
    },
  };
}

const mountedScreens = new Set<ReturnType<typeof createRoot>>();

/**
 * 账户会话（真 `useAccountContext` / `useAccountMode`）+ funds runtime + spot fake runtime。纯函数拼树，不做
 * wrapper 组件：React Compiler 会把读模块级 mocks 的 wrapper 记忆化。
 */
function tree(queryClient: QueryClient) {
  const master = mocks.masterWallet;
  // account mode 走真 `useAccountMode`：未解析（undefined）= HL `userAbstraction` 一直不回。
  const userAbstraction = () => {
    summary.modeCalls += 1;
    const answer = summary.modeAnswers.shift();
    if (answer === "error") return Promise.reject(new Error("userAbstraction unavailable"));
    return answer === "pending" || mocks.accountMode === undefined
      ? new Promise<never>(() => undefined)
      : Promise.resolve(mocks.accountMode as never);
  };
  return (
    <TestAccountProvider
      account={(master?.address ?? ADDRESS) as Address}
      custody={master === null ? null : "local"}
      platform={platformRuntime}
      accountMode={{ info: { userAbstraction } }}
    >
      <TestFundsProvider queryClient={queryClient} runtime={createFundsRuntime()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(spotRuntimeSlot, createSpotRuntime()),
            bindRuntime(perpsRuntimeSlot, createPerpsRuntime()),
            bindRuntime(
              outcomeRuntimeSlot,
              createTestOutcomeRuntime({ subscriptions: outcomeSdk }),
            ),
            bindRuntime(vaultsRuntimeSlot, createTestVaultsRuntime({ equities: summary.vaults })),
            bindRuntime(stakingRuntimeSlot, createTestStakingRuntime()),
            bindRuntime(lendingRuntimeSlot, createTestLendingRuntime()),
            bindRuntime(
              portfolioRuntimeSlot,
              createTestPortfolioRuntime({ history: (user) => summary.historyReads(user) }),
            ),
          ]}
        >
          <PortfolioScreen />
        </RuntimeRegistryProvider>
      </TestFundsProvider>
    </TestAccountProvider>
  );
}

/** outcome 实时帧（ctx + 一个 outcome coin 的 mid）：到齐后 outcome 估值才算可用，Portfolio Value 才能出数。 */
let outcomeSdk = new FakeSubscriptionClient();

/** 渲染并让各来源落地（React Query 经 setTimeout 回推、WS 帧按 rAF 合帧）。 */
async function renderScreen() {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  spotQueryClient = queryClient;
  outcomeSdk = new FakeSubscriptionClient();
  await act(async () => renderer.render(tree(queryClient)));
  mountedScreens.add(renderer);
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  if (summary.outcomeLive) {
    act(() => {
      outcomeSdk.push("spotAssetCtxs", undefined, []);
      outcomeSdk.push("allMids", undefined, { mids: { "#10": "0.5" } });
    });
  }
  await settleSpotReads();
  return renderer;
}

// 断言中途失败的用例也要卸载屏：留着一只在场的原生 sheet 会让后续用例的 sheet 永远排不上呈现位。
afterEach(async () => {
  for (const renderer of mountedScreens) {
    try {
      await act(async () => renderer.unmount());
    } catch {
      // 用例自己已卸载
    }
  }
  mountedScreens.clear();
});

beforeEach(() => {
  vi.clearAllMocks();
  nativeSheetFake.reset();
  resetFundsStores();
  funds.io = {};
  funds.exchangeFactoryThrows = false;
  spot.tokens = [];
  spot.balances = [];
  spot.account = "ready";
  spot.markets = [];
  spot.assetCtxs = [];
  mocks.demand = undefined;
  summary.perpsAccount = { accountValue: "308.35", marginUsed: "8.35" };
  summary.history = historyWire(HISTORY);
  summary.vaults = [];
  summary.outcomeLive = true;
  summary.modeAnswers = [];
  summary.modeCalls = 0;
  summary.historyReads.mockReset();
  summary.historyReads.mockImplementation(() => {
    const history = summary.history;
    if (history === "pending") return new Promise<never>(() => undefined);
    return history instanceof Error ? Promise.reject(history) : Promise.resolve(history);
  });
  unifiedWorld();
  setHideBalances(false);
  mocks.identity = { status: "authenticated", address: ADDRESS };
  mocks.refreshSpotAccount.mockImplementation(() => Promise.resolve());
  mocks.getUserFees.mockReset();
  feesResolve();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Account 屏 Header（SIGLA-1060）", () => {
  it("不放抽屉触发件（ADR-0286 §4 2026-11-19 修订：与 Trade 同形，抽屉靠左缘手势）", async () => {
    const renderer = await renderScreen();

    expect(byTestId(renderer.container, "drawer-trigger-portfolio")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("右槽不再有扫码 / 铃铛 / 齿轮（SIGLA-2355 单一入口：扫码进「+」菜单，通知与设置进抽屉）", async () => {
    const renderer = await renderScreen();

    for (const testID of ["wallet-scan", "wallet-notifications", "wallet-preferences"]) {
      expect(byTestId(renderer.container, testID)).toBeUndefined();
    }
    await act(async () => renderer.unmount());
  });
});

describe("Account 顶部提醒（SIGLA-1654：Home 下线后搬来）", () => {
  it("备份失败提醒 + 入金引导挂在子 tab 头之下、pager 之外，带当前地址", async () => {
    const renderer = await renderScreen();

    const notices = renderer.container.queryAll((element) => element.type === "AccountTopNotices");
    expect(notices).toHaveLength(1);
    expect(notices[0]?.props.address).toBe(ADDRESS);
    const pager = getByTestId(renderer.container, "portfolio-pager");
    expect(pager.queryAll((element) => element.type === "AccountTopNotices")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });
});

describe("三子 tab（SIGLA-1060）", () => {
  it("Portfolio / Perps / Assets 三档、默认 Portfolio，挂在钱包头里（滚动容器之外 ⇒ 吸顶）", async () => {
    const renderer = await renderScreen();

    const tabs = subTabs(renderer.container);
    expect(tabs.props.options.map((option: { label: string }) => option.label)).toEqual([
      "Portfolio",
      "Perps",
      "Assets",
    ]);
    expect(tabs.props.value).toBe("portfolio");
    // 子 tab 的祖先链上没有 ScrollView。
    const subSlot = renderer.container.queryAll((element) => element.type === "SafeAreaView")[0];
    expect(subSlot?.queryAll((element) => element.type === "LineTabs")).toHaveLength(1);
    const scrolls = renderer.container.queryAll((element) => element.type === "ScrollView");
    for (const scroll of scrolls) {
      expect(scroll.queryAll((element) => element.type === "LineTabs")).toHaveLength(0);
    }
    await act(async () => renderer.unmount());
  });

  it("Transfer 快捷操作拉起自持的划转 sheet；body 受理后交回 onDone 即关闭", async () => {
    const renderer = await renderScreen();
    const transferSheet = () => nativeSheetFake.sheet("internal-transfer-native-sheet");
    expect(transferSheet().mounted).toBe(false);

    await press(renderer.container, "portfolio-quick-transfer");
    await settleSheets();
    expect(transferSheet().mounted).toBe(true);
    const body = renderer.container.queryAll((el) => el.type === "InternalTransferSheet")[0];
    if (body === undefined) throw new Error("划转 body 未挂载");

    await act(async () => (body.props as { onDone: () => void }).onDone());
    await settleSheets();
    expect(transferSheet().mounted).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("Portfolio = 价值区 + 快捷操作；Perps = 账户模式摘要；Assets = spot 余额", async () => {
    // HYPE 无市场可估值：照列余额行，不计入 Portfolio Value（仍是 USDC 的 308.35）。
    spot.balances = [usdcBalance("308.35"), { ...ASSET_BALANCES.HYPE }];
    const renderer = await renderScreen();

    expect(getByTestId(renderer.container, "portfolio-account-value").props.children).toBe(
      "$308.35",
    );
    expect(byTestId(renderer.container, "portfolio-quick-deposit")).toBeDefined();
    expect(byTestId(renderer.container, "portfolio-account-summary-title")).toBeUndefined();

    await selectSubTab(renderer.container, "perps");
    expect(subTabs(renderer.container).props.value).toBe("perps");
    expect(getByTestId(renderer.container, "portfolio-account-summary-title").props.children).toBe(
      "Portfolio Value",
    );
    expect(byTestId(renderer.container, "portfolio-account-value")).toBeUndefined();
    expect(byTestId(renderer.container, "portfolio-quick-deposit")).toBeUndefined();

    await selectSubTab(renderer.container, "assets");
    expect(texts(renderer.container)).toContain("Asset / Balance");
    expect(texts(renderer.container)).toContain("HYPE");
    expect(byTestId(renderer.container, "portfolio-account-summary-title")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("横滑（SIGLA-1097）：邻页挂真实内容但退出 a11y 树；落定回写子 tab", async () => {
    const renderer = await renderScreen();

    // 停在 Portfolio：Perps 邻页已挂真内容（滑到一半看得见），但不在可见树里。
    const all = (testID: string) =>
      renderer.container.queryAll((element) => element.props.testID === testID);
    expect(all("portfolio-view-perps")).toHaveLength(1);
    expect(byTestId(renderer.container, "portfolio-view-perps")).toBeUndefined();

    await act(async () =>
      getByTestId(renderer.container, "portfolio-pager").props.onPageSelected({
        nativeEvent: { position: 1 },
      }),
    );
    expect(subTabs(renderer.container).props.value).toBe("perps");
    expect(byTestId(renderer.container, "portfolio-view-perps")).toBeDefined();
    expect(byTestId(renderer.container, "portfolio-view-portfolio")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("Allocation 与 Rewards / Account 导航区已删除", async () => {
    const renderer = await renderScreen();

    for (const tab of ["portfolio", "perps", "assets"] as const) {
      await selectSubTab(renderer.container, tab);
      const visible = texts(renderer.container);
      for (const removed of ["Allocation", "Rewards", "Fees & volume", "Referrals", "Wallet"]) {
        expect(visible).not.toContain(removed);
      }
    }
    await act(async () => renderer.unmount());
  });

  it("Assets 无行时分得清加载中 / 读失败 / 确实为空，不留空壳", async () => {
    // spot 账户帧首读不落地 ⇒ 余额行读 loading。
    spot.account = "pending";
    const loading = await renderScreen();
    await selectSubTab(loading.container, "assets");
    expect(byTestId(loading.container, "portfolio-spot-balances-loading")).toBeDefined();
    expect(texts(loading.container)).not.toContain("No balances yet");
    await act(async () => loading.unmount());

    // 从未拿到快照且回读连续失败到判错门 ⇒ error。
    spot.account = "error";
    const failed = await renderScreen();
    await selectSubTab(failed.container, "assets");
    await accountReadsFail();
    expect(texts(failed.container)).toContain("Balances unavailable");
    expect(texts(failed.container)).not.toContain("No balances yet");
    await act(async () => failed.unmount());

    spot.account = "ready";
    spot.balances = [];
    const empty = await renderScreen();
    await selectSubTab(empty.container, "assets");
    expect(texts(empty.container)).toContain("No balances yet");
    await act(async () => empty.unmount());
  });

  // 新鲜度（ADR-0324，SIG-182）：数量流 `spotState` 与估值流 `spotAssetCtxs` 取最差态，渲染同一个 FreshnessFrame。
  describe("Assets 新鲜度", () => {
    const iconCount = (container: TestInstance, state: "stale" | "lost") =>
      queryVisible(container, (element) => element.props.testID === `freshness-icon-${state}`)
        .length;
    const lostError = () => connectionTerminatedError();

    it("fresh 无提示；spotState 丢订阅 ⇒ lost 提示，估值流同理", async () => {
      assetsWorld();
      const renderer = await renderScreen();
      await selectSubTab(renderer.container, "assets");
      expect(byTestId(renderer.container, "freshness-notice")).toBeUndefined();

      await act(async () => {
        requireSpotRuntime().sdk.failConfirmed("spotState", { user: ADDRESS }, lostError());
      });
      await settleSpotReads();
      expect(iconCount(renderer.container, "lost")).toBe(1);
      expect(texts(renderer.container)).toContain(
        "Live balance updates lost. Showing the last known values.",
      );
      expect(texts(renderer.container)).toContain("HYPE");
      await act(async () => renderer.unmount());

      assetsWorld();
      const valuation = await renderScreen();
      await selectSubTab(valuation.container, "assets");
      await act(async () => {
        requireSpotRuntime().sdk.failConfirmed("spotAssetCtxs", undefined, lostError());
      });
      await settleSpotReads();
      expect(iconCount(valuation.container, "lost")).toBe(1);
      await act(async () => valuation.unmount());
    });

    it("🔴 spotState 订阅瞬时失效（重订超时）⇒ stale 提示「Balances are delayed.」，行仍在", async () => {
      assetsWorld();
      const renderer = await renderScreen();
      await selectSubTab(renderer.container, "assets");
      expect(iconCount(renderer.container, "stale")).toBe(0);

      await act(async () => {
        requireSpotRuntime().sdk.failConfirmed(
          "spotState",
          { user: ADDRESS },
          resubscribeTimeoutError(),
        );
      });
      await settleSpotReads();
      expect(iconCount(renderer.container, "stale")).toBe(1);
      expect(iconCount(renderer.container, "lost")).toBe(0);
      expect(texts(renderer.container)).toContain("Balances are delayed.");
      expect(texts(renderer.container)).toContain("HYPE");
      await act(async () => renderer.unmount());
    });
  });

  it("持仓全是估值 $0.00 的小额 / 未定价时照列原行，不谎称「暂无余额」", async () => {
    // PURR 0.001 × 0.09 估成 $0.00；GHOST 无市场估不出值。
    assetsWorld();
    spot.balances = [{ ...ASSET_BALANCES.PURR, total: "0.001" }, ASSET_BALANCES.GHOST];
    const renderer = await renderScreen();
    await selectSubTab(renderer.container, "assets");

    expect(texts(renderer.container)).toContain("PURR");
    expect(texts(renderer.container)).not.toContain("No balances yet");
    await act(async () => renderer.unmount());
  });
});

describe("区间档（SIGLA-1060）", () => {
  it("24H / 7D / 30D / All，默认 30D（徽标取 30D 窗口）", async () => {
    const renderer = await renderScreen();

    for (const key of ["24H", "7D", "30D", "All"]) {
      expect(byTestId(renderer.container, `portfolio-range-${key}`)).toBeDefined();
    }
    expect(getByTestId(renderer.container, "portfolio-range-30D").props.accessibilityState).toEqual(
      { selected: true },
    );
    expect(getByTestId(renderer.container, "portfolio-today-pnl").props.children).toBe(
      "+$12.50 (+5.00%)",
    );
    await act(async () => renderer.unmount());
  });
});

// ── SIGLA-1062：Account Value / PNL 指标切换 + Performance 区 ──

/** 节点的可见文本（`Row` 的数值节点子级是 `[value, sub && …]`，只取字符串段）。 */
/** testID 落在 Text 上取其自身文字；落在容器（如 StatePanel）上取其首个 Text（说明句）。 */
function textOf(container: TestInstance, testID: string): string {
  const node = getByTestId(container, testID);
  const text = node.type === "Text" ? node : node.queryAll((element) => element.type === "Text")[0];
  const children: unknown = text?.props.children;
  return (Array.isArray(children) ? children : [children])
    .filter((child): child is string => typeof child === "string")
    .join("");
}

function classOf(container: TestInstance, testID: string): string {
  return String(getByTestId(container, testID).props.className ?? "");
}

function curve(container: TestInstance): { values: number[]; color: string } {
  const node = container.queryAll((element) => element.type === "AreaCurve")[0];
  if (node === undefined) throw new Error("Missing AreaCurve");
  return { values: [...(node.props.values as number[])], color: String(node.props.color) };
}

async function press(container: TestInstance, testID: string) {
  await act(async () => getByTestId(container, testID).props.onPress());
}

describe("指标切换（SIGLA-1062）", () => {
  it("默认 Account Value：大数 = 实时 Total Equity（不取曲线末点）、徽标 = 区间盈亏、曲线 = 账户价值（accent）", async () => {
    const renderer = await renderScreen();

    expect(
      getByTestId(renderer.container, "portfolio-metric-value").props.accessibilityState,
    ).toEqual({ selected: true });
    // 30D 曲线末点是 262.5；大数必须是 balances 切片的 308.35。
    expect(textOf(renderer.container, "portfolio-account-value")).toBe("$308.35");
    expect(classOf(renderer.container, "portfolio-account-value")).toContain("text-foreground");
    expect(textOf(renderer.container, "portfolio-today-pnl")).toBe("+$12.50 (+5.00%)");
    expect(textOf(renderer.container, "portfolio-range-name")).toBe("30D");
    expect(curve(renderer.container)).toEqual({
      values: [250, 270, 262.5],
      color: darkPalette.primary,
    });
    await act(async () => renderer.unmount());
  });

  it("切 PNL：大数 = 区间盈亏按符号着色、徽标与区间名隐藏、曲线 = pnlHistory 随符号着色；切回复原", async () => {
    const renderer = await renderScreen();

    await press(renderer.container, "portfolio-metric-pnl");
    expect(
      getByTestId(renderer.container, "portfolio-metric-pnl").props.accessibilityState,
    ).toEqual({
      selected: true,
    });
    expect(textOf(renderer.container, "portfolio-account-value")).toBe("+$12.50");
    expect(classOf(renderer.container, "portfolio-account-value")).toContain("text-long");
    expect(byTestId(renderer.container, "portfolio-today-pnl")).toBeUndefined();
    expect(byTestId(renderer.container, "portfolio-range-name")).toBeUndefined();
    expect(curve(renderer.container)).toEqual({ values: [0, 20, 12.5], color: darkPalette.long });

    // 负盈亏档：大数与曲线同转跌色。
    await press(renderer.container, "portfolio-range-7D");
    expect(textOf(renderer.container, "portfolio-account-value")).toBe("-$1.23");
    expect(classOf(renderer.container, "portfolio-account-value")).toContain("text-short");
    expect(curve(renderer.container)).toEqual({ values: [0, -1.234], color: darkPalette.short });

    // 切回 Account Value：区间保持 7D，区间盈亏行跌色（照稿纯文字、无底色），曲线回 accent。
    await press(renderer.container, "portfolio-metric-value");
    expect(textOf(renderer.container, "portfolio-account-value")).toBe("$308.35");
    expect(textOf(renderer.container, "portfolio-today-pnl")).toBe("-$1.23 (-0.43%)");
    expect(classOf(renderer.container, "portfolio-today-pnl")).toContain("text-short");
    expect(curve(renderer.container)).toEqual({ values: [290, 289], color: darkPalette.primary });
    await act(async () => renderer.unmount());
  });

  it("PNL 指标下该档 pnlHistory 为空时出无历史空态，不画平线", async () => {
    summary.history = historyWire(
      HISTORY.map((s) => (s.range === "month" ? { ...s, pnlHistory: [] } : s)),
    );
    const renderer = await renderScreen();
    await press(renderer.container, "portfolio-metric-pnl");

    expect(byTestId(renderer.container, "portfolio-history-empty")).toBeDefined();
    expect(has(renderer.container, "AreaCurve")).toBe(false);
    await act(async () => renderer.unmount());
  });
});

describe("一个区间值驱动徽标 / 曲线 / Performance / 区间名（SIGLA-1062）", () => {
  const CASES = [
    {
      key: "24H",
      badge: "+$1.00 (+0.33%)",
      pnl: "+$1.00",
      pnlTone: "text-long",
      volume: "$62,300.00",
      drawdown: "0.00%",
      name: "24H",
      curve: [300, 301],
    },
    {
      key: "7D",
      badge: "-$1.23 (-0.43%)",
      pnl: "-$1.23",
      pnlTone: "text-short",
      volume: "$436,000.00",
      drawdown: "0.43%",
      name: "7D",
      curve: [290, 289],
    },
    {
      key: "30D",
      badge: "+$12.50 (+5.00%)",
      pnl: "+$12.50",
      pnlTone: "text-long",
      volume: "$1,870,000.50",
      drawdown: "2.78%",
      name: "30D",
      curve: [250, 270, 262.5],
    },
    {
      key: "All",
      // 起点账户价值 0 ⇒ 百分比未知，只出金额。
      badge: "+$58.20",
      pnl: "+$58.20",
      pnlTone: "text-long",
      volume: "$4,310,000.00",
      drawdown: "0.00%",
      name: "All time",
      curve: [0, 300],
    },
  ] as const;

  it("逐档切换：四处同帧跟随，Performance 三行与 web PerformanceCard 同口径", async () => {
    const renderer = await renderScreen();
    expect(texts(renderer.container)).toContain("Performance");

    for (const c of CASES) {
      await press(renderer.container, `portfolio-range-${c.key}`);
      expect(textOf(renderer.container, "portfolio-today-pnl")).toBe(c.badge);
      expect(curve(renderer.container).values).toEqual(c.curve);
      expect(textOf(renderer.container, "portfolio-performance-pnl")).toBe(c.pnl);
      expect(classOf(renderer.container, "portfolio-performance-pnl")).toContain(c.pnlTone);
      expect(textOf(renderer.container, "portfolio-performance-volume")).toBe(c.volume);
      expect(textOf(renderer.container, "portfolio-performance-max-drawdown")).toBe(c.drawdown);
      expect(textOf(renderer.container, "portfolio-range-name")).toBe(c.name);
      expect(textOf(renderer.container, "portfolio-performance-range")).toBe(c.name);
    }
    await act(async () => renderer.unmount());
  });

  it("Range PnL 分母不可用（All 档从零起步）时徽标只出金额，不印 `(+0.00%)`", async () => {
    const renderer = await renderScreen();
    await press(renderer.container, "portfolio-range-All");

    expect(textOf(renderer.container, "portfolio-today-pnl")).toBe("+$58.20");
    expect(textOf(renderer.container, "portfolio-today-pnl")).not.toContain("%");
    await act(async () => renderer.unmount());
  });

  it("该档快照缺席（HL 未回该窗口）时徽标与 Performance 印 `--`，不臆造 `$0.00`", async () => {
    summary.history = historyWire(HISTORY.filter((s) => s.range !== "month"));
    const renderer = await renderScreen();

    expect(byTestId(renderer.container, "portfolio-today-pnl")).toBeUndefined();
    expect(byTestId(renderer.container, "portfolio-history-empty")).toBeDefined();
    for (const row of ["pnl", "volume", "max-drawdown"]) {
      expect(textOf(renderer.container, `portfolio-performance-${row}`)).toBe("--");
    }
    expect(texts(renderer.container)).not.toContain("$0.00");
    await act(async () => renderer.unmount());
  });
});

describe("隐私眼睛（ADR-0137 · SIGLA-1062）", () => {
  it("开启：大数 / 徽标 / PNL / Volume 遮罩并中性化颜色，Max Drawdown 照常；偏好跨重挂载保留", async () => {
    const renderer = await renderScreen();
    await press(renderer.container, "portfolio-range-7D");
    await press(renderer.container, "portfolio-hide-pnl");

    expect(getByTestId(renderer.container, "portfolio-hide-pnl").props.accessibilityLabel).toBe(
      "Show balances",
    );
    expect(textOf(renderer.container, "portfolio-account-value")).toBe("••••••");
    expect(textOf(renderer.container, "portfolio-today-pnl")).toBe("••••••");
    expect(classOf(renderer.container, "portfolio-today-pnl")).toContain("text-foreground");
    expect(textOf(renderer.container, "portfolio-performance-pnl")).toBe("••••••");
    expect(classOf(renderer.container, "portfolio-performance-pnl")).not.toContain("text-short");
    expect(textOf(renderer.container, "portfolio-performance-volume")).toBe("••••••");
    expect(textOf(renderer.container, "portfolio-performance-max-drawdown")).toBe("0.43%");

    // PNL 指标：大数遮罩 + 中性色，曲线转中性（不从颜色泄露方向）。
    await press(renderer.container, "portfolio-metric-pnl");
    expect(textOf(renderer.container, "portfolio-account-value")).toBe("••••••");
    expect(classOf(renderer.container, "portfolio-account-value")).not.toContain("text-short");
    expect(curve(renderer.container).color).toBe(darkPalette.text3);
    await act(async () => renderer.unmount());

    // 写的是共享偏好而不是屏级 state：重挂载仍遮罩。
    const remounted = await renderScreen();
    expect(textOf(remounted.container, "portfolio-account-value")).toBe("••••••");
    await act(async () => remounted.unmount());
  });
});

describe("Portfolio 子视图切片三态（SIGLA-506 判据迁入 · SIGLA-1062）", () => {
  it("loading / error / unavailable：不出 Performance 区间三行（区头与 userFees 两行照常）", async () => {
    for (const kind of ["loading", "error", "unavailable"] as const) {
      // userFees 两行按费率读的落地时刻切 14 日窗口：只假 Date（见 SIGLA-1063 组）。
      vi.useFakeTimers({ toFake: ["Date"], now: FEES_FETCHED_AT });
      arrangeSummaryRead(kind);
      const renderer = await renderWithFees();
      for (const row of ["pnl", "volume", "max-drawdown"]) {
        expect(byTestId(renderer.container, `portfolio-performance-${row}`)).toBeUndefined();
        expect(
          byTestId(renderer.container, `portfolio-performance-${row}-loading`),
        ).toBeUndefined();
      }
      // unavailable 由「不要数据」的屏级需求驱动，费率读同样不发起：14D 行只在另两态断言。
      if (kind !== "unavailable") {
        expect(textOf(renderer.container, "portfolio-14d-volume-value")).toBe("$13.3K");
      }
      expectNoFinancialFallback(renderer.container);
      await act(async () => renderer.unmount());
      vi.useRealTimers();
    }
  });

  it("history 切片不可用：不画曲线，徽标与 Performance 印 `Unavailable`；当前权益照常", async () => {
    // `/info portfolio` 读失败 ⇒ 历史切片 unavailable（整份读降为 degraded，当前权益照常）。
    summary.history = new Error("portfolio unavailable");
    const renderer = await renderScreen();

    expect(has(renderer.container, "AreaCurve")).toBe(false);
    expect(byTestId(renderer.container, "portfolio-history-unavailable")).toBeDefined();
    expect(byTestId(renderer.container, "portfolio-today-pnl-unavailable")).toBeDefined();
    for (const row of ["pnl", "volume", "max-drawdown"]) {
      expect(textOf(renderer.container, `portfolio-performance-${row}`)).toBe("Unavailable");
    }
    expect(textOf(renderer.container, "portfolio-account-value")).toBe("$308.35");

    // PNL 指标下大数也跟 history 切片走。
    await press(renderer.container, "portfolio-metric-pnl");
    expect(textOf(renderer.container, "portfolio-account-value")).toBe("Unavailable");
    expect(texts(renderer.container)).not.toContain("$0.00");
    expect(texts(renderer.container)).not.toContain("0.00%");
    await act(async () => renderer.unmount());
  });

  it("history 切片仍在读：曲线与 Performance 出骨架，不出假值", async () => {
    summary.history = "pending";
    const renderer = await renderScreen();

    expect(byTestId(renderer.container, "portfolio-history-loading")).toBeDefined();
    for (const row of ["pnl", "volume", "max-drawdown"]) {
      expect(byTestId(renderer.container, `portfolio-performance-${row}-loading`)).toBeDefined();
      expect(byTestId(renderer.container, `portfolio-performance-${row}`)).toBeUndefined();
    }
    expect(texts(renderer.container)).not.toContain("$0.00");
    expect(texts(renderer.container)).not.toContain("0.00%");
    await act(async () => renderer.unmount());
  });

  it("余额切片不可用：Account value 印 `Unavailable` 不是 `--`；仍在读出骨架", async () => {
    // Vault 权益读失败 ⇒ Total Equity 的一个分量未知，余额切片整片 unavailable。
    summary.vaults = new Error("vault equities unavailable");
    const unavailable = await renderScreen();
    expect(textOf(unavailable.container, "portfolio-account-value")).toBe("Unavailable");
    expect(texts(unavailable.container)).not.toContain("--");
    await act(async () => unavailable.unmount());

    // Vault 权益仍在读 ⇒ 余额切片 loading；另有历史切片失败，整份读才是 degraded 而非整块骨架。
    summary.vaults = "pending";
    summary.history = new Error("portfolio unavailable");
    const loading = await renderScreen();
    expect(byTestId(loading.container, "portfolio-account-value-loading")).toBeDefined();
    expect(byTestId(loading.container, "portfolio-account-value")).toBeUndefined();
    await act(async () => loading.unmount());
  });
});

describe("账户摘要五态在两个子视图都不回退（SIGLA-506 判据迁入）", () => {
  for (const tab of ["portfolio", "perps"] as const) {
    describe(`${tab} 子视图`, () => {
      it("loading 只出骨架，不出任何金融结论", async () => {
        arrangeSummaryRead("loading");
        const renderer = await renderScreen();
        await selectSubTab(renderer.container, tab);

        expect(byTestId(renderer.container, "portfolio-account-summary-skeleton")).toBeDefined();
        expect(retryButtons(renderer.container)).toHaveLength(0);
        expectNoFinancialFallback(renderer.container);
        await act(async () => renderer.unmount());
      });

      it("error 出可访问说明 + Retry；Retry 单飞", async () => {
        // 无快照的 error：账户模式仍在读，而模式输入之一（spot 账户帧）已连续失败到判错门。
        // （模式读本身失败也落 error，但它的 Retry 是 React Query 无数据重取，在途期间读回到 loading 骨架，
        // 「Retrying…」要靠走 feed 回读的输入来看。）
        mocks.accountMode = undefined;
        spot.account = "error";
        const renderer = await renderScreen();
        await selectSubTab(renderer.container, tab);
        await accountReadsFail();

        expect(alertTextIn(renderer.container, "portfolio-account-summary-error")).toBe(
          "We couldn’t load your account summary.",
        );
        expectNoFinancialFallback(renderer.container);
        // Retry 只重取失败的那条来源（spot 账户回读），让它停在途中：单飞标记要等它落地才解除。
        mocks.refreshSpotAccount.mockClear();
        mocks.refreshSpotAccount.mockImplementation(() => new Promise<never>(() => undefined));
        const retryButton = () =>
          getByTestId(renderer.container, "portfolio-account-summary-error-retry");
        await act(async () => retryButton().props.onPress());
        expect(mocks.refreshSpotAccount).toHaveBeenCalledTimes(1);
        expect(retryButton().props.disabled).toBe(true);
        expect(texts(renderer.container)).toContain("Retrying…");

        // 在途时再点（直接调回调，绕过置灰）也不发第二发。
        await act(async () => retryButton().props.onPress());
        expect(mocks.refreshSpotAccount).toHaveBeenCalledTimes(1);
        await act(async () => renderer.unmount());
      });

      it("unavailable 不给 Retry", async () => {
        arrangeSummaryRead("unavailable");
        const renderer = await renderScreen();
        await selectSubTab(renderer.container, tab);

        expect(byTestId(renderer.container, "portfolio-account-summary-unavailable")).toBeDefined();
        expect(retryButtons(renderer.container)).toHaveLength(0);
        expectNoFinancialFallback(renderer.container);
        await act(async () => renderer.unmount());
      });

      it("degraded 保留快照 + 提示；stale 与 partial 文案可区分", async () => {
        // partial：历史切片读失败（其余切片构成一致快照）。
        summary.history = new Error("portfolio unavailable");
        const partial = await renderScreen();
        await selectSubTab(partial.container, tab);

        const kept =
          tab === "portfolio" ? "portfolio-account-value" : "portfolio-account-summary-title";
        expect(byTestId(partial.container, kept)).toBeDefined();
        expect(alertTextIn(partial.container, "portfolio-account-summary-degraded")).toBe(
          "Some account data is unavailable right now.",
        );
        await act(async () => partial.unmount());

        // stale：全部就绪后下拉刷新，历史重读失败——React Query 留着上一份，整份快照保留并标 stale。
        summary.history = historyWire(HISTORY);
        const stale = await renderScreen();
        await selectSubTab(stale.container, tab);
        summary.history = new Error("portfolio refresh failed");
        await act(async () => refreshControlOf(visiblePage(stale.container)).props.onRefresh());
        await settleSpotReads();
        expect(byTestId(stale.container, kept)).toBeDefined();
        expect(alertTextIn(stale.container, "portfolio-account-summary-degraded")).toBe(
          "Some account data couldn’t be refreshed. Showing the last values that loaded.",
        );
        await act(async () => stale.unmount());
      });
    });
  }
});

describe("下拉刷新按子视图分通道（SIGLA-1060）", () => {
  it("Portfolio / Perps 打账户摘要手势刷新，Assets 打余额手势刷新——互不扇出", async () => {
    // 账户摘要通道重取它的全部来源（含账户价值历史）；余额通道只回读 spot 账户帧（fake runtime 的
    // `accountFeed.refresh` spy）。用「历史是否重读」区分两条通道：余额通道不该碰它。
    const renderer = await renderScreen();
    const historyReads = () => summary.historyReads.mock.calls.length;
    const initialReads = historyReads();

    await act(async () => refreshControlOf(visiblePage(renderer.container)).props.onRefresh());
    await settleSpotReads();
    expect(historyReads()).toBe(initialReads + 1);

    await selectSubTab(renderer.container, "perps");
    await act(async () => refreshControlOf(visiblePage(renderer.container)).props.onRefresh());
    await settleSpotReads();
    expect(historyReads()).toBe(initialReads + 2);

    await selectSubTab(renderer.container, "assets");
    mocks.refreshSpotAccount.mockClear();
    await act(async () => refreshControlOf(visiblePage(renderer.container)).props.onRefresh());
    await settleSpotReads();
    expect(mocks.refreshSpotAccount).toHaveBeenCalledTimes(1);
    expect(historyReads()).toBe(initialReads + 2);
    await act(async () => renderer.unmount());
  });

  it("转圈受控于当前子视图通道的手势生命周期", async () => {
    const renderer = await renderScreen();
    // 摘要通道这一发手势挂在历史重读上：未落地前 Portfolio 页转圈，Assets 页（余额通道）不转。
    summary.history = "pending";
    await act(async () => {
      void refreshControlOf(visiblePage(renderer.container)).props.onRefresh();
    });
    expect(refreshControlOf(visiblePage(renderer.container)).props.refreshing).toBe(true);

    await selectSubTab(renderer.container, "assets");
    expect(refreshControlOf(visiblePage(renderer.container)).props.refreshing).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("通道拿到的是 read identity 与屏级需求，壳不自己决定刷哪几条", async () => {
    const renderer = await renderScreen();
    // 读源按 read identity 取数，屏级需求要数据 ⇒ 账户帧按该地址订阅。
    expect(summary.historyReads).toHaveBeenCalledWith(ADDRESS);
    expect(perpsRuntime().sdk.activeKeys()).toContain(`allDexsClearinghouseState:${ADDRESS}`);

    await selectSubTab(renderer.container, "assets");
    await settleSpotReads();
    mocks.refreshSpotAccount.mockClear();
    await act(async () => refreshControlOf(visiblePage(renderer.container)).props.onRefresh());
    expect(mocks.refreshSpotAccount).toHaveBeenCalledWith(ADDRESS);
    await act(async () => renderer.unmount());
  });
});

describe("身份未定（pending）", () => {
  it("出头部骨架 + 价值区骨架，不转圈", async () => {
    mocks.identity = { status: "authenticated", address: undefined };
    const renderer = await renderScreen();

    expect(byTestId(renderer.container, "portfolio-account-summary-skeleton")).toBeDefined();
    expect(has(renderer.container, "ActivityIndicator")).toBe(false);
    expect(subTabs(renderer.container).props.value).toBe("portfolio");
    await act(async () => renderer.unmount());
  });
});

describe("未登录态（SIGLA-1065）", () => {
  beforeEach(() => {
    mocks.identity = { status: "unauthenticated", address: undefined };
  });

  /** 屏上全部可点元素（带 onPress 的节点）。 */
  function pressables(container: TestInstance): TestInstance[] {
    return container.queryAll((element) => typeof element.props.onPress === "function");
  }

  it("照稿 disconnected 版：$0.00 + 中性徽标、Connect wallet、三行 0 值、空态", async () => {
    const renderer = await renderScreen();
    const visible = texts(renderer.container);

    // 头部「Account / Not connected」块随 SIGLA-2351 退场：左槽改为全局抽屉触发件（访客态也开抽屉）。
    for (const text of [
      "Account Value",
      "$0.00",
      "+$0.00 (0.00%)",
      "Today",
      "Connect wallet",
      "Deposit",
      "Withdraw",
      "Transfer",
      "Available Margin",
      "Margin in Use",
      "Unrealized PnL",
      "No positions yet",
      "Connect a wallet to view your balances, positions and trading activity.",
    ]) {
      expect(visible).toContain(text);
    }
    // 三行 0 值（Row 的值节点带 sub 槽，children 不是纯字符串，按锚点取）。
    for (const [testID, value] of [
      ["portfolio-guest-available-margin", "$0.00"],
      ["portfolio-guest-margin-in-use", "$0.00"],
      ["portfolio-guest-unrealized-pnl", "+$0.00"],
    ] as const) {
      expect([getByTestId(renderer.container, testID).props.children].flat()[0]).toBe(value);
    }
    // 钱包头与已登录态同形：无抽屉触发件（ADR-0286 §4 修订），右槽整组已删（SIGLA-2355）；稿里的 qr / transfer 假入口已去。
    expect(byTestId(renderer.container, "drawer-trigger-portfolio")).toBeUndefined();
    expect(byTestId(renderer.container, "wallet-notifications")).toBeUndefined();
    expect(byTestId(renderer.container, "wallet-preferences")).toBeUndefined();
    expect(byTestId(renderer.container, "portfolio-guest-receive")).toBeUndefined();
    expect(byTestId(renderer.container, "portfolio-guest-transfer")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("钱包头以下的可点元素都拉起现有登录 sheet，别无他去", async () => {
    const renderer = await renderScreen();
    // 头部左槽是抽屉触发件（SIGLA-2351），右槽已删（SIGLA-2355），都不在「拉登录」之列。
    const targets = pressables(renderer.container);

    // 主按钮 + 3 置灰快捷键 = 4；少了说明有元素漏接登录。
    expect(targets).toHaveLength(4);
    for (const target of targets) {
      accountGate.requestLogin.mockClear();
      await act(async () => target.props.onPress());
      expect(accountGate.requestLogin).toHaveBeenCalledTimes(1);
    }
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("不显示任何来自缓存的真实数字，也不挂已登录壳（子 tab / 复制 / 摘要读）", async () => {
    const renderer = await renderScreen();
    const visible = texts(renderer.container);

    for (const real of ["$308.35", "$300.00", "$8.35", "$1,234.00"]) {
      expect(visible).not.toContain(real);
    }
    expect(byTestId(renderer.container, "portfolio-subtab")).toBeUndefined();
    // 摘要读源没挂：它的历史来源一次都没被读过。
    expect(summary.historyReads).not.toHaveBeenCalled();
    expect(mocks.getUserFees).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("不在账户 provider 树内（unconfigured）走诊断文案，不出登录 CTA", async () => {
    mocks.identity = { status: "unconfigured", address: undefined };
    const renderer = await renderScreen();

    expect(texts(renderer.container)).toContain("Login isn’t configured");
    expect(byTestId(renderer.container, "portfolio-login-cta")).toBeUndefined();
    await act(async () => renderer.unmount());
  });
});

describe("Performance 区 14D Volume 行 + Volume History sheet（SIGLA-1063）", () => {
  // 「最近 14 个已结束 UTC 日」按费率读的落地时刻切：只假 Date，把读时刻钉在夹具的 FEES_FETCHED_AT。
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: FEES_FETCHED_AT });
  });
  /** 点行呈现卡片自持的 sheet（SIGLA-1917）：body 就挂在屏的子树里，断言面收窄到 sheet body 本身。 */
  async function openVolumeHistory(container: TestInstance) {
    await press(container, "portfolio-14d-volume");
    // 根由用例自己卸载；`unmount` 留空让既有收尾写法不变。
    return {
      container: getByTestId(container, "portfolio-volume-history-sheet"),
      unmount: () => undefined,
    };
  }

  function rowTexts(container: TestInstance, date: string): string[] {
    return texts(getByTestId(container, `portfolio-volume-row-${date}`));
  }

  it("行值 = 与 web 同一投影的 14 个已结束 UTC 日 weighted 合计，读的是 read identity + 屏级需求", async () => {
    const renderer = await renderWithFees();

    expect(textOf(renderer.container, "portfolio-14d-volume-value")).toBe("$13.3K");
    expect(texts(renderer.container)).toContain("14D Volume");
    expect(mocks.getUserFees).toHaveBeenCalledWith(ADDRESS);
    await act(async () => renderer.unmount());
  });

  it("Fees (Taker / Maker) 行：perps 费率 4 位百分比、不随隐私遮罩，点按跳 /fees", async () => {
    const renderer = await renderWithFees();
    expect(textOf(renderer.container, "portfolio-fees-value")).toBe("0.0450% / 0.0150%");

    await press(renderer.container, "portfolio-hide-pnl");
    expect(textOf(renderer.container, "portfolio-fees-value")).toBe("0.0450% / 0.0150%");

    await press(renderer.container, "portfolio-fees");
    expect(mocks.push).toHaveBeenCalledWith("/fees");
    await act(async () => renderer.unmount());
  });

  it("首载出骨架、失败印 Unavailable——都不出假 `$0`", async () => {
    mocks.getUserFees.mockImplementation(() => new Promise<never>(() => undefined));
    const loading = await renderWithFees();
    expect(byTestId(loading.container, "portfolio-14d-volume-loading")).toBeDefined();
    expect(byTestId(loading.container, "portfolio-14d-volume-value")).toBeUndefined();
    await act(async () => loading.unmount());

    mocks.getUserFees.mockImplementation(() => Promise.reject(new Error("userFees unavailable")));
    const failed = await renderWithFees();
    expect(textOf(failed.container, "portfolio-14d-volume-value")).toBe("Unavailable");
    expect(texts(failed.container)).not.toContain("$0");
    await act(async () => failed.unmount());
  });

  it("后台 refetch 失败但有缓存：照常展示缓存值", async () => {
    const renderer = await renderWithFees();
    // 首拉成功后后台重取失败：React Query 保留缓存值、只翻 isError。
    mocks.getUserFees.mockImplementation(() => Promise.reject(new Error("userFees unavailable")));
    await act(async () => {
      await spotQueryClient?.refetchQueries({ queryKey: ["perps", "userFees"] });
    });
    expect(textOf(renderer.container, "portfolio-14d-volume-value")).toBe("$13.3K");
    await act(async () => renderer.unmount());
  });

  it("点行拉起 sheet：14 行（切掉今天与第 15 天）、新→旧、Date / Exchange / weighted Maker / Taker", async () => {
    const screen = await renderWithFees();
    const sheet = await openVolumeHistory(screen.container);

    expect(texts(sheet.container)).toEqual(
      expect.arrayContaining(["Volume History", "Date", "Exchange", "Maker", "Taker"]),
    );
    const rows = sheet.container.queryAll((element) =>
      String(element.props.testID ?? "").startsWith("portfolio-volume-row-"),
    );
    expect(rows.map((row) => row.props.testID)).toEqual(
      DAILY_USER_VLM.slice(1, 15).map((row) => `portfolio-volume-row-${row.date}`),
    );
    expect(rowTexts(sheet.container, "2026-10-05")).toEqual(["10-05", "$4.84M", "$251", "$1.0K"]);
    expect(rowTexts(sheet.container, "2026-10-04")).toEqual(["10-04", "$8.05M", "$0", "$1.0K"]);
    expect(texts(sheet.container)).not.toContain("$10.00M");
    await act(async () => sheet.unmount());
    await act(async () => screen.unmount());
  });

  it("自己零成交的行弱化 Maker / Taker，Exchange 不弱化", async () => {
    const screen = await renderWithFees();
    const sheet = await openVolumeHistory(screen.container);

    const cells = (date: string) =>
      getByTestId(sheet.container, `portfolio-volume-row-${date}`).queryAll(
        (element) => element.type === "Text",
      );
    const idle = cells("2026-09-30");
    expect(idle[1]?.props.className).toContain("text-foreground");
    expect(idle[2]?.props.className).toContain("text-text-3");
    expect(idle[3]?.props.className).toContain("text-text-3");
    expect(cells("2026-10-01")[3]?.props.className).toContain("text-foreground");
    await act(async () => sheet.unmount());
    await act(async () => screen.unmount());
  });

  it("脚注只写 HL fees 文档载明的口径（不写 outcome 双倍）", async () => {
    const screen = await renderWithFees();
    const sheet = await openVolumeHistory(screen.container);

    const footnote = textOf(sheet.container, "portfolio-volume-history-footnote");
    expect(footnote).toContain("UTC");
    expect(footnote).toContain("exclude the current day");
    expect(footnote).toContain("spot volume counts double");
    expect(footnote).not.toContain("outcome");
    await act(async () => sheet.unmount());
    await act(async () => screen.unmount());
  });

  it("sheet 失败态：说明 + Retry 走查询 refetch，不出假行", async () => {
    mocks.getUserFees.mockImplementation(() => Promise.reject(new Error("userFees unavailable")));
    const screen = await renderWithFees();
    const sheet = await openVolumeHistory(screen.container);
    // sheet 挂上新观察者会对失败的查询再取一次：等这次重取落定（仍失败）再断言。
    await settleSpotReads();

    expect(byTestId(sheet.container, "portfolio-volume-history-error")).toBeDefined();
    expect(texts(sheet.container).some((text) => text.startsWith("$"))).toBe(false);
    const readsBefore = mocks.getUserFees.mock.calls.length;
    await act(async () =>
      getByTestId(sheet.container, "portfolio-volume-history-error-retry").props.onPress(),
    );
    expect(mocks.getUserFees).toHaveBeenCalledTimes(readsBefore + 1);
    await act(async () => sheet.unmount());
    await act(async () => screen.unmount());
  });

  it("隐私开启：行金额与用户 Maker / Taker 遮罩，全交易所 Exchange 照常", async () => {
    setHideBalances(true);
    const screen = await renderWithFees();
    expect(textOf(screen.container, "portfolio-14d-volume-value")).toBe("••••••");

    const sheet = await openVolumeHistory(screen.container);
    expect(rowTexts(sheet.container, "2026-10-05")).toEqual([
      "10-05",
      "$4.84M",
      "••••••",
      "••••••",
    ]);
    await act(async () => sheet.unmount());
    await act(async () => screen.unmount());
  });
});

describe("Perps 子视图账户卡（SIGLA-1064）", () => {
  async function renderPerps() {
    const renderer = await renderScreen();
    await selectSubTab(renderer.container, "perps");
    return renderer;
  }

  /** 填充卡内的行：标签与值交替（释义入口只包标签，不额外出文字）。 */
  function cardRows(container: TestInstance): string[] {
    return texts(getByTestId(container, "portfolio-perps-rows"));
  }

  it("Manual：Perps Equity 大数 + Unrealized PNL 次行 + 照稿五行（cross 口径），不出 Spot / Balance", async () => {
    manualWorld();
    const renderer = await renderPerps();

    expect(textOf(renderer.container, "portfolio-account-summary-title")).toBe("Perps Equity");
    expect(textOf(renderer.container, "portfolio-perps-headline")).toBe("$60.00");
    expect(textOf(renderer.container, "portfolio-unrealized-pnl")).toBe("+$2.00");
    expect(classOf(renderer.container, "portfolio-unrealized-pnl")).toContain("text-long");
    expect(cardRows(renderer.container)).toEqual([
      "Available Margin",
      "$300.00",
      "Margin Used",
      "$8.35",
      "Maintenance Margin",
      "$5.40",
      "Margin Ratio",
      "9.00%",
      "Account Leverage",
      "1.50×",
    ]);
    for (const absent of ["Spot", "Balance", "Account Equity", "Perps Overview"]) {
      expect(texts(renderer.container)).not.toContain(absent);
    }
    await act(async () => renderer.unmount());
  });

  it("Unified：大数 = Portfolio Value，cross 风险行集，无「Perps Equity」假数", async () => {
    const renderer = await renderPerps();

    expect(textOf(renderer.container, "portfolio-account-summary-title")).toBe("Portfolio Value");
    expect(textOf(renderer.container, "portfolio-perps-headline")).toBe("$308.35");
    expect(textOf(renderer.container, "portfolio-unrealized-pnl")).toBe("+$26.08");
    expect(cardRows(renderer.container)).toEqual([
      "Available Margin",
      "$300.00",
      "Margin Used",
      "$8.35",
      "Perps Maintenance Margin",
      "$7.70",
      "Unified Account Ratio",
      "2.50%",
      "Unified Account Leverage",
      "0.80×",
    ]);
    expect(texts(renderer.container).some((text) => text.includes("Perps Equity"))).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("Portfolio Margin：大数 = Portfolio Value，含 Borrow Cap Used，无「Perps Equity」", async () => {
    portfolioMarginWorld();
    const renderer = await renderPerps();

    expect(textOf(renderer.container, "portfolio-account-summary-title")).toBe("Portfolio Value");
    expect(textOf(renderer.container, "portfolio-perps-headline")).toBe("$1,000.00");
    expect(textOf(renderer.container, "portfolio-unrealized-pnl")).toBe("-$3.50");
    expect(classOf(renderer.container, "portfolio-unrealized-pnl")).toContain("text-short");
    expect(cardRows(renderer.container)).toEqual([
      "Available Margin",
      "$300.00",
      "Margin Used",
      "$8.35",
      "Perps Maintenance Margin",
      "$12.00",
      "Portfolio Margin Ratio",
      "12.00%",
      "Borrow Cap Used",
      "40.00%",
      "Portfolio Account Leverage",
      "2.25×",
    ]);
    expect(texts(renderer.container).some((text) => text.includes("Perps Equity"))).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("风险档只认投影：投影标 high 就按 high 着色并进读屏名（照稿不出徽标）", async () => {
    // 维持保证金 54 / cross 账户价值 60 ⇒ 90%，投影判 high（阈值归 portfolio 领域层，壳只读档位）。
    manualWorld({ maintenance: "54" });
    const renderer = await renderPerps();

    const ratio = getByTestId(renderer.container, "portfolio-account-ratio");
    expect(String(ratio.props.className)).toContain("text-short");
    expect(ratio.props.accessibilityLabel).toBe("90.00%, High risk");
    expect(texts(renderer.container)).not.toContain("High risk");
    await act(async () => renderer.unmount());

    manualWorld();
    const normal = await renderPerps();
    expect(classOf(normal.container, "portfolio-account-ratio")).toContain("text-long");
    await act(async () => normal.unmount());
  });

  it("隐私开启：大数 / 未实现盈亏 / 保证金金额遮罩且中性色，Margin Ratio 与 Account Leverage 照常", async () => {
    manualWorld();
    setHideBalances(true);
    const renderer = await renderPerps();

    expect(textOf(renderer.container, "portfolio-perps-headline")).toBe("••••••");
    expect(textOf(renderer.container, "portfolio-unrealized-pnl")).toBe("••••••");
    expect(classOf(renderer.container, "portfolio-unrealized-pnl")).not.toContain("text-long");
    for (const testID of [
      "portfolio-available-margin",
      "portfolio-margin-in-use",
      "portfolio-maintenance-margin",
    ]) {
      expect(textOf(renderer.container, testID)).toBe("••••••");
    }
    expect(textOf(renderer.container, "portfolio-account-ratio")).toBe("9.00%");
    expect(textOf(renderer.container, "portfolio-account-leverage")).toBe("1.50×");
    await act(async () => renderer.unmount());
  });

  it("保证金切片不可用：两行印 `Unavailable`（遮罩态也不例外），其余行照常", async () => {
    manualWorld();
    summary.vaults = new Error("vault equities unavailable");
    setHideBalances(true);
    const renderer = await renderPerps();

    expect(textOf(renderer.container, "portfolio-available-margin")).toBe("Unavailable");
    expect(textOf(renderer.container, "portfolio-margin-in-use")).toBe("Unavailable");
    expect(textOf(renderer.container, "portfolio-account-leverage")).toBe("1.50×");
    await act(async () => renderer.unmount());
  });

  it("模式已知而单值缺席：只该处 `--`（遮罩态也是 `--`，藏起来 ≠ 没数据）", async () => {
    // outcome 实时帧未到 ⇒ Portfolio Value 不可估（大数缺席），perps 风险各值照常；历史切片另失败，
    // 整份读才是带快照的 degraded（否则余额切片 loading 会让整块退回骨架）。
    summary.outcomeLive = false;
    summary.history = new Error("portfolio unavailable");
    setHideBalances(true);
    const renderer = await renderPerps();

    expect(textOf(renderer.container, "portfolio-perps-headline")).toBe("--");
    expect(textOf(renderer.container, "portfolio-account-ratio")).toBe("2.50%");
    await act(async () => renderer.unmount());
  });

  it("释义：Maintenance Margin / Margin Ratio / Account Leverage 点标签拉起说明", async () => {
    manualWorld();
    const renderer = await renderPerps();

    for (const info of ["maintenance-margin", "cross-margin-ratio", "cross-leverage"]) {
      expect(
        getByTestId(renderer.container, `account-summary-info-trigger-${info}`).props
          .accessibilityHint,
      ).toEqual(expect.any(String));
    }

    // 行自持释义 sheet（SIGLA-1917）：点标签呈现同段说明，Done 收起，可再次打开。
    const infoBody = () =>
      renderer.container.queryAll(
        (element) => element.type === "InfoSheet" && element.props.title === "Margin Ratio",
      )[0];
    expect(infoBody()).toBeUndefined();
    await press(renderer.container, "account-summary-info-trigger-cross-margin-ratio");
    expect(infoBody()?.props.description).toBe(
      getByTestId(renderer.container, "account-summary-info-trigger-cross-margin-ratio").props
        .accessibilityHint,
    );
    await act(async () => (infoBody()?.props.onClose as () => void)());
    expect(infoBody()).toBeUndefined();
    await press(renderer.container, "account-summary-info-trigger-cross-margin-ratio");
    expect(infoBody()).toBeDefined();
    await act(async () => renderer.unmount());
  });
});

describe("Perps 子视图持仓 / 挂单（SIGLA-1064）", () => {
  function panel(container: TestInstance): TestInstance {
    const [node] = queryVisible(container, (element) => element.type === "PositionsOrdersPanel");
    if (node === undefined) throw new Error("Missing PositionsOrdersPanel");
    return node;
  }

  it("以 Account 宿主嵌入同一个 `PositionsOrdersPanel`，读的是 read identity；只在 Perps 子视图出现", async () => {
    const renderer = await renderScreen();
    expect(
      queryVisible(renderer.container, (element) => element.type === "PositionsOrdersPanel"),
    ).toHaveLength(0);

    await selectSubTab(renderer.container, "perps");
    expect(panel(renderer.container).props.address).toBe(ADDRESS);
    expect(panel(renderer.container).props.embed).toBe("account");
    // 挂在子视图滚动容器里（外层 ScrollView 负责滚动，面板按内容自然高度）。
    const scroll = getByTestId(renderer.container, "portfolio-view-perps");
    expect(scroll.queryAll((element) => element.type === "PositionsOrdersPanel")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("摘要读失败 / 加载中不连带藏掉持仓与平仓入口", async () => {
    for (const kind of ["loading", "error"] as const) {
      arrangeSummaryRead(kind);
      const renderer = await renderScreen();
      await selectSubTab(renderer.container, "perps");
      expect(panel(renderer.container).props.address).toBe(ADDRESS);
      await act(async () => renderer.unmount());
    }
  });

  it("点卡片市场名：选该永续市场并跳 Trade tab", async () => {
    const renderer = await renderScreen();
    await selectSubTab(renderer.container, "perps");

    expect(readActivePerpCoin()).not.toBe("BTC");
    await act(async () => panel(renderer.container).props.onSelectMarket("BTC"));
    expect(readActivePerpCoin()).toBe("BTC");
    expect(mocks.navigate).toHaveBeenCalledWith("/(tabs)/trade");
    await act(async () => renderer.unmount());
  });
});

describe("Assets 子视图：资产列表 + 资产详情 sheet（SIGLA-1066）", () => {
  beforeEach(() => {
    assetsWorld();
  });

  async function renderAssets() {
    const renderer = await renderScreen();
    await selectSubTab(renderer.container, "assets");
    return renderer;
  }

  async function openDetail(container: TestInstance, assetId: string) {
    await press(container, `portfolio-asset-${assetId}`);
    await settleSheets();
    return sheetHandle(container, DETAIL_SHEET);
  }

  it("表头照稿；行 = symbol + 数量 ↔ 估值 + PNL (ROE %)，按投影给的顺序排列", async () => {
    const renderer = await renderAssets();

    expect(texts(renderer.container)).toEqual(
      expect.arrayContaining(["Asset / Balance", "USDC Value / PNL"]),
    );
    const rowIds = renderer.container
      .queryAll((el) => /^portfolio-asset-[A-Z]+-\d+$/.test(String(el.props.testID ?? "")))
      .map((el) => el.props.testID as string);
    expect(rowIds).toEqual([
      "portfolio-asset-HYPE-150",
      "portfolio-asset-USDC-0",
      "portfolio-asset-PURR-1",
      "portfolio-asset-GHOST-9",
    ]);
    expect(textOf(renderer.container, "portfolio-asset-HYPE-150-total")).toBe("12.5");
    expect(textOf(renderer.container, "portfolio-asset-HYPE-150-value")).toBe("$500.00");
    expect(textOf(renderer.container, "portfolio-asset-HYPE-150-pnl")).toBe("+$50.00 (+11.1%)");
    expect(classOf(renderer.container, "portfolio-asset-HYPE-150-pnl")).toContain("text-long");
    expect(classOf(renderer.container, "portfolio-asset-PURR-1-pnl")).toContain("text-short");
    await act(async () => renderer.unmount());
  });

  it("无成本口径的 PNL 印「—」弱化；估不出值的估值印「—」，不臆造 $0.00", async () => {
    spot.balances = [ASSET_BALANCES.USDC, ASSET_BALANCES.GHOST];
    const renderer = await renderAssets();

    expect(textOf(renderer.container, "portfolio-asset-USDC-0-pnl")).toBe("—");
    expect(classOf(renderer.container, "portfolio-asset-USDC-0-pnl")).toContain("text-text-3");
    expect(textOf(renderer.container, "portfolio-asset-GHOST-9-value")).toBe("—");
    expect(textOf(renderer.container, "portfolio-asset-GHOST-9-pnl")).toBe("—");
    expect(texts(renderer.container)).not.toContain("$0.00");
    await act(async () => renderer.unmount());
  });

  it("隐私：数量 / 估值 / PNL 遮罩且去涨跌色，「—」不遮", async () => {
    spot.balances = [ASSET_BALANCES.HYPE, ASSET_BALANCES.USDC];
    setHideBalances(true);
    const renderer = await renderAssets();

    expect(textOf(renderer.container, "portfolio-asset-HYPE-150-total")).toBe("••••••");
    expect(textOf(renderer.container, "portfolio-asset-HYPE-150-value")).toBe("••••••");
    expect(textOf(renderer.container, "portfolio-asset-HYPE-150-pnl")).toBe("••••••");
    expect(classOf(renderer.container, "portfolio-asset-HYPE-150-pnl")).not.toContain("text-long");
    expect(textOf(renderer.container, "portfolio-asset-USDC-0-pnl")).toBe("—");
    await act(async () => renderer.unmount());
  });

  it("点行拉起详情 sheet：头部 symbol + 全称 + 估值，填充卡四行；底部 Send + EVM ⇄ Core", async () => {
    spot.balances = [ASSET_BALANCES.HYPE, ASSET_BALANCES.USDC];
    const renderer = await renderAssets();
    const sheet = await openDetail(renderer.container, "HYPE-150");

    expect(texts(sheet.container)).toEqual(expect.arrayContaining(["HYPE", "Hyperliquid"]));
    expect(textOf(sheet.container, "portfolio-asset-value")).toBe("$500.00");
    expect(textOf(sheet.container, "portfolio-asset-total")).toBe("12.5 HYPE");
    expect(textOf(sheet.container, "portfolio-asset-available")).toBe("10 HYPE");
    expect(textOf(sheet.container, "portfolio-asset-pnl")).toBe("+$50.00 (+11.1%)");
    expect(classOf(sheet.container, "portfolio-asset-pnl")).toContain("text-long");
    expect(textOf(sheet.container, "portfolio-asset-contract")).toBe("0x0d01…11ec");
    for (const label of ["Total Balance", "Available Balance", "PNL (ROE %)", "Contract"]) {
      expect(texts(sheet.container)).toContain(label);
    }
    expect(texts(sheet.container)).toContain("Send");
    expect(texts(sheet.container)).toContain("EVM ⇄ Core");
    await act(async () => sheet.unmount());
    await act(async () => renderer.unmount());
  });

  it("Contract 点按复制完整 tokenId，值原位保留，限时已复制反馈 1.4s 后复原", async () => {
    spot.balances = [ASSET_BALANCES.HYPE];
    const renderer = await renderAssets();
    const sheet = await openDetail(renderer.container, "HYPE-150");
    // 读都落地后再假时钟：「已复制」反馈的 1.4s 计时由测试推进。
    vi.useFakeTimers();
    const label = () =>
      getByTestId(sheet.container, "portfolio-asset-contract-copy").props.accessibilityLabel;

    await press(sheet.container, "portfolio-asset-contract-copy");
    expect(mocks.setStringAsync).toHaveBeenCalledWith("0x0d01dc56dcaaca66ad901c959b4011ec");
    expect(textOf(sheet.container, "portfolio-asset-contract")).toBe("0x0d01…11ec");
    expect(label()).toBe("Contract copied");

    await act(async () => vi.advanceTimersByTime(1400));
    expect(label()).toBe("Copy contract");
    await act(async () => sheet.unmount());
    await act(async () => renderer.unmount());
  });

  it("USDC 的 Contract 显示 Native、未收录 token 印「—」，二者都不可复制；PNL 无成本口径印「—」", async () => {
    spot.balances = [ASSET_BALANCES.USDC, ASSET_BALANCES.PURR];
    const renderer = await renderAssets();

    const usdc = await openDetail(renderer.container, "USDC-0");
    expect(textOf(usdc.container, "portfolio-asset-contract")).toBe("Native");
    expect(byTestId(usdc.container, "portfolio-asset-contract-copy")).toBeUndefined();
    expect(textOf(usdc.container, "portfolio-asset-pnl")).toBe("—");
    expect(byTestId(usdc.container, "portfolio-asset-full-name")).toBeUndefined();
    await act(async () => usdc.unmount());

    const purr = await openDetail(renderer.container, "PURR-1");
    expect(textOf(purr.container, "portfolio-asset-contract")).toBe("—");
    expect(byTestId(purr.container, "portfolio-asset-contract-copy")).toBeUndefined();
    await act(async () => purr.unmount());
    await act(async () => renderer.unmount());
  });

  it("sheet 自读同一份余额读：数据更新跟着走；资产不在余额里时说清楚，读失败不冒充「没了」", async () => {
    spot.balances = [ASSET_BALANCES.HYPE];
    const renderer = await renderAssets();
    const sheet = await openDetail(renderer.container, "HYPE-150");

    // 账户帧更新：HYPE 涨到 13 枚 ⇒ 13 × 40 = $520，sheet 跟着重渲。
    await pushSpotBalances([{ ...ASSET_BALANCES.HYPE, total: "13" }]);
    expect(textOf(sheet.container, "portfolio-asset-value")).toBe("$520.00");

    // 回读失败：快照保留、只翻 error——sheet 不把读失败说成「资产没了」。
    await accountReadsFail();
    expect(byTestId(sheet.container, "portfolio-asset-gone")).toBeUndefined();

    // 转光：新帧里不再有 HYPE ⇒ 明说资产已不在余额里。
    await pushSpotBalances([]);
    expect(byTestId(sheet.container, "portfolio-asset-gone")).toBeDefined();
    expect(byTestId(sheet.container, "portfolio-asset-value")).toBeUndefined();
    await act(async () => sheet.unmount());
    await act(async () => renderer.unmount());
  });

  it("隐私：详情 sheet 遮金额，Contract 是公开身份不遮", async () => {
    spot.balances = [ASSET_BALANCES.HYPE];
    setHideBalances(true);
    const renderer = await renderAssets();
    const sheet = await openDetail(renderer.container, "HYPE-150");

    for (const id of [
      "portfolio-asset-value",
      "portfolio-asset-total",
      "portfolio-asset-available",
      "portfolio-asset-pnl",
    ]) {
      expect(textOf(sheet.container, id)).toBe("••••••");
    }
    expect(classOf(sheet.container, "portfolio-asset-pnl")).not.toContain("text-long");
    expect(textOf(sheet.container, "portfolio-asset-contract")).toBe("0x0d01…11ec");
    await act(async () => sheet.unmount());
    await act(async () => renderer.unmount());
  });
});

describe("Assets · Send sheet（SIGLA-1067）", () => {
  const SELF = "0x1111111111111111111111111111111111112222";
  const FRIEND = "0x3333333333333333333333333333333333334444";
  const HYPE_META = {
    name: "HYPE",
    index: 150,
    tokenId: "0x0d01dc56dcaaca66ad901c959b4011ec",
    weiDecimals: 8,
    isHyperEvmNative: true,
    evmContract: null,
  };
  const USDC_META = {
    name: "USDC",
    index: 0,
    tokenId: "0x6d1e7cde53ba9467b783cb7c530ce054",
    weiDecimals: 8,
    isHyperEvmNative: false,
    evmContract: null,
  };
  /** HL `preTransferCheck` 应答：缺省 = 老地址、无费用、未制裁 ⇒ 直接发（不进确认档）。 */
  const CLEAR_CHECK = { fee: "0", isSanctioned: false, userExists: true, userHasSentTx: true };
  /** SDK 本地校验失败（POST 之前）：确定没发出（preDispatch），走通用本地化摘要、不锁表单。 */
  function notSent(message: string): Error {
    return Object.assign(new Error(message), { name: "ValidationError" });
  }

  // HL 写口与前置检查的替身：断言真 hook 交给已发布通道的参数。
  let sendAsset = vi.fn((_params: unknown): Promise<unknown> => Promise.resolve({ status: "ok" }));
  let preTransferCheck = vi.fn((_params: { user: string; source: string }): Promise<unknown> =>
    Promise.resolve(CLEAR_CHECK),
  );
  let ledgerUpdates: unknown[] = [];

  beforeEach(() => {
    mocks.masterWallet = { address: SELF };
    mocks.accountMode = "default";
    mocks.withdrawable = "40";
    spot.tokens = [USDC_META, HYPE_META];
    spot.balances = [{ coin: "HYPE", token: 150, total: "12.5", hold: "0", entryNtl: "0" }];
    sendAsset = vi.fn((_params: unknown): Promise<unknown> => Promise.resolve({ status: "ok" }));
    preTransferCheck = vi.fn((_params: { user: string; source: string }): Promise<unknown> =>
      Promise.resolve(CLEAR_CHECK),
    );
    ledgerUpdates = [];
    funds.io = {
      info: {
        preTransferCheck: (params: { user: string; source: string }) => preTransferCheck(params),
        userNonFundingLedgerUpdates: () => Promise.resolve(ledgerUpdates),
        subAccounts: () => Promise.resolve([]),
      },
      exchange: { sendAsset: (params: unknown) => sendAsset(params) },
      readHyperUnitProtocolReferences: () => Promise.resolve({ addresses: [], nonces: [] }),
    };
  });

  /** 资产列表 → 详情 sheet → Send：详情关闭后接续呈现的 Send sheet。 */
  /** 资产列表 → 详情 sheet（行来自 spot 账户帧的真投影，`assetId` = `coin-token`）。 */
  async function openSendDetail(assetId = "HYPE-150") {
    const screen = await renderScreen();
    await selectSubTab(screen.container, "assets");
    await press(screen.container, `portfolio-asset-${assetId}`);
    await settleSheets();
    await settleSpotReads();
    return screen;
  }

  async function openSend(assetId = "HYPE-150") {
    const screen = await openSendDetail(assetId);
    await press(sheetHandle(screen.container, DETAIL_SHEET).container, "portfolio-asset-send");
    // 详情原生关闭完成后才接 Send（无关操作依次呈现）。
    await settleSheets();
    // Send sheet 自读账户模式 / HL 账本（真 hook，React Query 经 setTimeout 回推）：给几拍真实时钟落地。
    await settleSpotReads();
    expect(nativeSheetFake.sheet(DETAIL_SHEET).mounted).toBe(false);
    const sheet = sheetHandle(screen.container, FLOW_SHEET);
    const cleanup = async () => {
      await act(async () => screen.unmount());
    };
    return { sheet, cleanup };
  }

  async function type(container: TestInstance, testID: string, value: string) {
    await act(async () => getByTestId(container, testID).props.onChangeText(value));
  }

  function submitButton(container: TestInstance, testID = "core-token-send-submit") {
    const node = getByTestId(container, testID);
    return { disabled: Boolean(node.props.disabled), label: texts(node).join("") };
  }

  /** 填好一笔并提交（真 hook：preTransferCheck → 门 → `sendAsset`），让 mutation 回推落地。 */
  async function submitSend(container: TestInstance, destination: string, amount: string) {
    await type(container, "core-token-send-destination", destination);
    await type(container, "core-token-send-amount", amount);
    await press(container, "core-token-send-submit");
    await settleSpotReads();
  }

  /** 延后作答的 promise：测试手动 resolve / reject，模拟签名 / 查询在途。 */
  function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  it("详情 Send（surface）把 sheet 换成该 token 的 Send sheet", async () => {
    const { sheet, cleanup } = await openSend();

    expect(textOf(sheet.container, "core-token-send-title")).toBe("Send HYPE");
    expect(byTestId(sheet.container, "core-token-send-destination")).toBeDefined();
    await cleanup();
  });

  it("读源接线：资产取 spot 元数据、额度口径 spotHold ?? hold；成功后刷 spot + perps 账户", async () => {
    spot.balances = [
      { coin: "HYPE", token: 150, total: "12.5", hold: "2", spotHold: "3", entryNtl: "0" },
    ];
    const { sheet, cleanup } = await openSend();

    // 可用额 = total − (spotHold ?? hold) = 12.5 − 3，按 HYPE 8 位精度展示。
    expect(textOf(sheet.container, "core-token-send-available")).toBe("9.50000000 HYPE available");

    // 写后回读 = portfolio 的真 `useRefreshAccountBalances`（perps account + spot 账户 + 资金历史；
    // 一条失败不外抛见其测试）：perps 腿落到 perps 替身、spot 腿落到 fake runtime 的回读 spy。
    refreshPerpsSummary?.mockClear();
    mocks.refreshSpotAccount.mockClear();
    await submitSend(sheet.container, FRIEND, "1");
    // wire 资产 = spot 元数据里的该 token（`name:tokenId`）。
    expect(sendAsset).toHaveBeenCalledWith(
      expect.objectContaining({ token: `HYPE:${HYPE_META.tokenId}`, sourceDex: "spot" }),
    );
    expect(refreshPerpsSummary).toHaveBeenCalledTimes(1);
    expect(mocks.refreshSpotAccount).toHaveBeenCalledTimes(1);
    expect(mocks.refreshSpotAccount).toHaveBeenCalledWith(SELF);
    await cleanup();
  });

  it("余额行消失（转光）时保留资产身份、额度按 0，不回落成别的币", async () => {
    const { sheet, cleanup } = await openSend();
    // Send sheet 开着时账户帧里的 HYPE 没了（别处转光）。
    await pushSpotBalances([]);

    expect(textOf(sheet.container, "core-token-send-title")).toBe("Send HYPE");
    expect(textOf(sheet.container, "core-token-send-available")).toBe("0.00000000 HYPE available");
    await type(sheet.container, "core-token-send-amount", "1");
    expect(textOf(sheet.container, "core-token-send-amount-error")).toBe(
      "Amount exceeds your available balance",
    );
    await cleanup();
  });

  it("地址校验与 web 同文案；空地址不报错只置灰", async () => {
    const { sheet, cleanup } = await openSend();
    const error = () => byTestId(sheet.container, "core-token-send-destination-error");

    expect(error()).toBeUndefined();
    expect(submitButton(sheet.container).disabled).toBe(true);

    await type(sheet.container, "core-token-send-destination", "0x123");
    expect(textOf(sheet.container, "core-token-send-destination-error")).toBe(
      "Enter a valid Hyperliquid account address",
    );
    await type(sheet.container, "core-token-send-destination", SELF);
    expect(textOf(sheet.container, "core-token-send-destination-error")).toBe(
      "You cannot send to your own account",
    );
    await type(sheet.container, "core-token-send-destination", FRIEND);
    expect(error()).toBeUndefined();
    await cleanup();
  });

  it("数量校验 + Max：可用额按资产精度展示，Max 填入已量化的上限，超额 / 非正给可读错误", async () => {
    const { sheet, cleanup } = await openSend();

    expect(textOf(sheet.container, "core-token-send-available")).toBe("12.50000000 HYPE available");
    await type(sheet.container, "core-token-send-destination", FRIEND);

    await type(sheet.container, "core-token-send-amount", "13");
    expect(textOf(sheet.container, "core-token-send-amount-error")).toBe(
      "Amount exceeds your available balance",
    );
    expect(submitButton(sheet.container).disabled).toBe(true);

    await type(sheet.container, "core-token-send-amount", "0");
    expect(textOf(sheet.container, "core-token-send-amount-error")).toBe(
      "Enter an amount greater than zero",
    );

    await press(sheet.container, "core-token-send-max");
    expect(getByTestId(sheet.container, "core-token-send-amount").props.value).toBe("12.5");
    expect(byTestId(sheet.container, "core-token-send-amount-error")).toBeUndefined();
    expect(submitButton(sheet.container)).toEqual({ disabled: false, label: "Send" });
    await cleanup();
  });

  it("输入期闸：非数字与超出资产精度的整次编辑被否决，保留上一版", async () => {
    const { sheet, cleanup } = await openSend();
    const value = () =>
      getByTestId(sheet.container, "core-token-send-amount").props.value as string;

    await type(sheet.container, "core-token-send-amount", "1.12345678");
    expect(value()).toBe("1.12345678");
    await type(sheet.container, "core-token-send-amount", "1.123456789");
    expect(value()).toBe("1.12345678");
    await type(sheet.container, "core-token-send-amount", "1.1a");
    expect(value()).toBe("1.12345678");
    await cleanup();
  });

  it("提交：按填写值查地址再发 sendAsset；成功 toast + 关 sheet", async () => {
    const { sheet, cleanup } = await openSend();
    await submitSend(sheet.container, FRIEND, "1.5");

    expect(preTransferCheck).toHaveBeenCalledWith({ user: FRIEND, source: SELF });
    expect(sendAsset).toHaveBeenCalledTimes(1);
    expect(sendAsset).toHaveBeenCalledWith({
      destination: FRIEND,
      sourceDex: "spot",
      destinationDex: "spot",
      token: `HYPE:${HYPE_META.tokenId}`,
      amount: "1.5",
      fromSubAccount: "",
    });
    expect(mocks.notify).toHaveBeenCalledWith("Transfer submitted", "success");
    await settleSheets();
    expect(nativeSheetFake.sheet(FLOW_SHEET).mounted).toBe(false);
    await cleanup();
  });

  it("提交中两态：查地址时「Checking address…」、签名时「Sending…」，均置灰且不重复入队", async () => {
    const check = deferred<unknown>();
    const signing = deferred<unknown>();
    preTransferCheck.mockImplementationOnce(() => check.promise);
    sendAsset.mockImplementationOnce(() => signing.promise);
    const { sheet, cleanup } = await openSend();
    await submitSend(sheet.container, FRIEND, "1");

    expect(submitButton(sheet.container)).toEqual({ disabled: true, label: "Checking address…" });
    await press(sheet.container, "core-token-send-submit");
    expect(preTransferCheck).toHaveBeenCalledTimes(1);

    await act(async () => check.resolve(CLEAR_CHECK));
    await settleSpotReads();
    expect(submitButton(sheet.container)).toEqual({ disabled: true, label: "Sending…" });
    await press(sheet.container, "core-token-send-submit");
    expect(preTransferCheck).toHaveBeenCalledTimes(1);
    expect(sendAsset).toHaveBeenCalledTimes(1);
    await cleanup();
  });

  it("失败只给本地化摘要，不透传底层 error 原文", async () => {
    const raw = "Internal error: signature 0xdeadbeef nonce 17 rejected by provider";
    sendAsset.mockImplementationOnce(() => Promise.reject(notSent(raw)));
    const { sheet, cleanup } = await openSend();
    await submitSend(sheet.container, FRIEND, "1");

    expect(textOf(sheet.container, "core-token-send-error")).toBe(
      "The funding request could not be completed.",
    );
    expect(texts(sheet.container).join(" ")).not.toContain("0xdeadbeef");
    await cleanup();
  });

  it("签名中关掉 sheet：失败只剩 toast（本地化摘要），也不再去关 sheet（免得关掉重开的那一次）", async () => {
    const signing = deferred<unknown>();
    sendAsset.mockImplementationOnce(() => signing.promise);
    const { sheet, cleanup } = await openSend();
    await submitSend(sheet.container, FRIEND, "1");

    await act(async () => nativeSheetFake.sheet(FLOW_SHEET).userDismiss());
    await act(async () => signing.reject(notSent("raw provider text")));
    await settleSpotReads();

    expect(mocks.notify).toHaveBeenCalledWith(
      "The funding request could not be completed.",
      "error",
    );
    expect(nativeSheetFake.sheet(FLOW_SHEET).dismissCalls).toBe(0);
    await cleanup();
  });

  it("查地址期间关掉 sheet 而结果要确认：toast 提示没发出去", async () => {
    const check = deferred<unknown>();
    preTransferCheck.mockImplementationOnce(() => check.promise);
    const { sheet, cleanup } = await openSend();
    await submitSend(sheet.container, FRIEND, "1");

    await act(async () => nativeSheetFake.sheet(FLOW_SHEET).userDismiss());
    // 新地址（没发过交易）⇒ 门要求显式确认。
    await act(async () => check.resolve({ ...CLEAR_CHECK, userHasSentTx: false }));
    await settleSpotReads();

    expect(mocks.notify).toHaveBeenCalledWith(
      "Confirm the transfer details to continue",
      "warning",
    );
    expect(sendAsset).not.toHaveBeenCalled();
    expect(nativeSheetFake.sheet(FLOW_SHEET).dismissCalls).toBe(0);
    await cleanup();
  });

  it("制裁：命中的地址给拒发说明、不可提交、不签名；换个地址自然解除", async () => {
    preTransferCheck.mockImplementation(({ user }) =>
      Promise.resolve({
        ...CLEAR_CHECK,
        isSanctioned: user.toLowerCase() === FRIEND.toLowerCase(),
      }),
    );
    const { sheet, cleanup } = await openSend();
    await submitSend(sheet.container, FRIEND, "1");

    expect(sendAsset).not.toHaveBeenCalled();
    expect(textOf(sheet.container, "core-token-send-sanctioned")).toBe(
      "This address cannot receive transfers.",
    );
    expect(submitButton(sheet.container).disabled).toBe(true);

    await type(
      sheet.container,
      "core-token-send-destination",
      "0x5555555555555555555555555555555555556666",
    );
    expect(byTestId(sheet.container, "core-token-send-sanctioned")).toBeUndefined();
    expect(submitButton(sheet.container).disabled).toBe(false);
    await cleanup();
  });

  it("Pre-Transfer Check 要确认：复核上 wire 的地址 / 金额 / 费用 + 新地址提示，必勾才可发；Back 作废这一笔（连同确认失败的旧错误）", async () => {
    // 有激活费 + 新地址 ⇒ 门要求确认；金额按资产精度量化后上 wire。
    preTransferCheck.mockImplementation(() =>
      Promise.resolve({ fee: "1", isSanctioned: false, userExists: false, userHasSentTx: false }),
    );
    const { sheet, cleanup } = await openSend();
    await submitSend(sheet.container, FRIEND, "1.23456789");

    expect(byTestId(sheet.container, "core-token-send-destination")).toBeUndefined();
    expect(textOf(sheet.container, "core-token-send-confirm-destination")).toBe(FRIEND);
    expect(textOf(sheet.container, "core-token-send-confirm-amount")).toBe("1.23456789 HYPE");
    expect(textOf(sheet.container, "core-token-send-confirm-fee")).toBe("1 USDC");
    expect(byTestId(sheet.container, "core-token-send-confirm-new")).toBeDefined();

    expect(submitButton(sheet.container, "core-token-send-confirm-submit").disabled).toBe(true);
    await press(sheet.container, "core-token-send-confirm-submit");
    expect(sendAsset).not.toHaveBeenCalled();

    await press(sheet.container, "core-token-send-confirm-acknowledge");
    expect(
      getByTestId(sheet.container, "core-token-send-confirm-acknowledge").props.accessibilityState,
    ).toEqual({ checked: true });

    // 确认失败（拒签）：错误留在确认视图；Back 作废这一笔，旧错误不跟回表单。
    sendAsset.mockImplementationOnce(() => Promise.reject(notSent("rejected")));
    await press(sheet.container, "core-token-send-confirm-submit");
    await settleSpotReads();
    expect(textOf(sheet.container, "core-token-send-error")).toBe(
      "The funding request could not be completed.",
    );
    await press(sheet.container, "core-token-send-confirm-back");
    expect(byTestId(sheet.container, "core-token-send-confirm")).toBeUndefined();
    expect(byTestId(sheet.container, "core-token-send-destination")).toBeDefined();
    expect(byTestId(sheet.container, "core-token-send-error")).toBeUndefined();

    // 重新提交 → 确认 → 发出：上 wire 的就是复核过的量化金额。发出即请持有者关闭；替身不自动落定关闭。
    await press(sheet.container, "core-token-send-submit");
    await settleSpotReads();
    await press(sheet.container, "core-token-send-confirm-acknowledge");
    nativeSheetFake.autoSettle = false;
    await press(sheet.container, "core-token-send-confirm-submit");
    await settleSpotReads();
    expect(sendAsset).toHaveBeenCalledTimes(2);
    expect(sendAsset).toHaveBeenLastCalledWith(
      expect.objectContaining({ destination: FRIEND, amount: "1.23456789" }),
    );
    expect(mocks.notify).toHaveBeenCalledWith("Transfer submitted", "success");
    expect(nativeSheetFake.sheet(FLOW_SHEET).dismissCalls).toBe(1);
    await cleanup();
  });

  it("费用未知 / 为零时确认视图不画费用行", async () => {
    preTransferCheck.mockImplementation(() =>
      Promise.resolve({ ...CLEAR_CHECK, userHasSentTx: false }),
    );
    const { sheet, cleanup } = await openSend();
    await submitSend(sheet.container, FRIEND, "1");

    expect(byTestId(sheet.container, "core-token-send-confirm")).toBeDefined();
    expect(byTestId(sheet.container, "core-token-send-confirm-fee")).toBeUndefined();
    await cleanup();
  });

  it("账户档：USDC 且非统一账户才给 Perps / Spot 切换（切档清空金额、额度换成 withdrawable）；HYPE 只走 Spot", async () => {
    spot.balances = [
      { coin: "USDC", token: 0, total: "100", hold: "0", entryNtl: "0" },
      { coin: "HYPE", token: 150, total: "12.5", hold: "0", entryNtl: "0" },
    ];
    const usdc = await openSend("USDC-0");
    expect(textOf(usdc.sheet.container, "core-token-send-available")).toBe(
      "100.00000000 USDC available",
    );
    await type(usdc.sheet.container, "core-token-send-amount", "5");
    const legs = getByTestId(usdc.sheet.container, "core-token-send-account");
    expect(legs.type).toBe("Segmented");
    await act(async () => legs.props.onChange("perps"));
    expect(getByTestId(usdc.sheet.container, "core-token-send-account").props.value).toBe("perps");
    expect(getByTestId(usdc.sheet.container, "core-token-send-amount").props.value).toBe("");
    // Perps 档额度 = perps `withdrawable`（40），按 Perps 资产精度展示。
    expect(textOf(usdc.sheet.container, "core-token-send-available")).toBe("40.00 USDC available");
    await usdc.cleanup();

    const hype = await openSend();
    expect(textOf(hype.sheet.container, "core-token-send-account")).toBe("Spot Account");
    await hype.cleanup();
  });

  it("统一账户单档印 Trading Account", async () => {
    mocks.accountMode = "unifiedAccount";
    const { sheet, cleanup } = await openSend();

    expect(textOf(sheet.container, "core-token-send-account")).toBe("Trading Account");
    await cleanup();
  });

  it("最近收款人：地址框空时列出（取自 HL 账本），点按填入", async () => {
    ledgerUpdates = [
      {
        time: 200,
        hash: "0xrecent",
        delta: {
          type: "send",
          user: SELF,
          destination: FRIEND,
          token: "HYPE",
          amount: "1",
          nonce: 7,
        },
      },
    ];
    const { sheet, cleanup } = await openSend();

    await press(sheet.container, `core-token-send-recent-${FRIEND}`);
    expect(getByTestId(sheet.container, "core-token-send-destination").props.value).toBe(FRIEND);
    expect(byTestId(sheet.container, "core-token-send-recent-list")).toBeUndefined();
    await cleanup();
  });

  it("读中 / 读失败（可重试）/ 元数据缺失三态分清，不挂表单", async () => {
    // 行在列表里 ⇒ 账户快照与元数据都已到过：「读中」只会出现在按下 Send 之后、Send sheet 首帧前
    // spot 元数据重读且未落地（替身逐步推进详情关闭，同 EVM ⇄ Core 组）。
    const loadingScreen = await openSendDetail();
    nativeSheetFake.autoSettle = false;
    await press(
      sheetHandle(loadingScreen.container, DETAIL_SHEET).container,
      "portfolio-asset-send",
    );
    requireSpotRuntime().info.getSpotMetadataDto = () => new Promise<never>(() => undefined);
    await act(async () => {
      void spotQueryClient?.resetQueries();
    });
    await settleSpotReads();
    await act(async () => nativeSheetFake.sheet(DETAIL_SHEET).completeDismiss());
    await settleSheets();
    const loading = sheetHandle(loadingScreen.container, FLOW_SHEET);
    expect(byTestId(loading.container, "core-token-send-loading")).toBeDefined();
    expect(byTestId(loading.container, "core-token-send-destination")).toBeUndefined();
    await act(async () => loadingScreen.unmount());
    nativeSheetFake.reset();

    // 快照已到之后账户读连续失败：读失败态盖过表单，Retry 回读 spot 账户。
    const failedScreen = await openSendDetail();
    await accountReadsFail();
    await press(
      sheetHandle(failedScreen.container, DETAIL_SHEET).container,
      "portfolio-asset-send",
    );
    await settleSheets();
    await settleSpotReads();
    const failed = sheetHandle(failedScreen.container, FLOW_SHEET);
    expect(byTestId(failed.container, "core-token-send-balance-unavailable")).toBeDefined();
    await press(failed.container, "core-token-send-balance-unavailable-retry");
    expect(mocks.refreshSpotAccount).toHaveBeenCalled();
    await act(async () => failedScreen.unmount());

    spot.tokens = [USDC_META];
    const missing = await openSend();
    expect(textOf(missing.sheet.container, "core-token-send-metadata-unavailable")).toBe(
      "Send metadata is unavailable",
    );
    await missing.cleanup();
  });
});

describe("Assets · EVM ⇄ Core sheet（SIGLA-1068）", () => {
  const SELF = "0x1111111111111111111111111111111111112222";
  const TX = "0xabcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789" as const;
  const PURR_META: SpotTokenFixture = {
    name: "PURR",
    index: 1,
    tokenId: "0xc4bf3f870c0e9465323c0b6ed28096c2",
    weiDecimals: 5,
    isHyperEvmNative: false,
    evmContract: { address: "0x9b498c3c8a0b8cd8ba1d9851d40d186f1872b44e", extraWeiDecimals: 13 },
  };
  const UNLINKED_META = {
    name: "GHOST",
    index: 9,
    tokenId: "0x0000000000000000000000000000ghost",
    weiDecimals: 2,
    isHyperEvmNative: false,
    evmContract: null,
  };
  const HYPE_META = {
    name: "HYPE",
    index: 150,
    tokenId: "0x0d01dc56dcaaca66ad901c959b4011ec",
    weiDecimals: 8,
    isHyperEvmNative: true,
    evmContract: null,
  };
  // USDC 经 CoreDepositWallet 链接（kind = coreDepositWallet）：Spot→EVM 走提现同一道提交前闸。
  const USDC_META: SpotTokenFixture = {
    name: "USDC",
    index: 0,
    tokenId: "0x6d1e7cde53ba9467b783cb7c530ce054",
    weiDecimals: 8,
    isHyperEvmNative: false,
    evmContract: {
      address: platformRuntime.network.getCoreDepositWalletAddress(),
      extraWeiDecimals: -2,
    },
  };
  // Core 可用额 = total − hold = 10。
  const PURR_BALANCE: SpotBalanceFields = {
    coin: "PURR",
    token: 1,
    total: "12",
    hold: "2",
    entryNtl: "0",
  };
  /** Core spot 侧 HYPE 行：gas 余额 = 它的 spot 可用额。 */
  function hypeBalance(total: string): SpotBalanceFields {
    return { coin: "HYPE", token: 150, total, hold: "0", entryNtl: "0" };
  }
  const availability = createCoreEvmTransferAsset({
    name: PURR_META.name,
    tokenIndex: PURR_META.index,
    tokenId: PURR_META.tokenId,
    coreWeiDecimals: PURR_META.weiDecimals,
    evmContract: PURR_META.evmContract as never,
    isHyperEvmNative: false,
    coreDepositWallet: {
      walletAddress: platformRuntime.network.getCoreDepositWalletAddress(),
      usdcAddress: platformRuntime.network.getHyperEvmUsdcAddress(),
    },
  });
  if (!availability.available) throw new Error("PURR 资产夹具非法");
  const PURR_ASSET = availability.asset;
  const CHAIN_ID = platformRuntime.network.getHyperEvmChainId();
  /** Spot→EVM 固定 200k gas：gas 价 1 gwei ⇒ 预估 0.0002 HYPE。 */
  const GWEI = 1_000_000_000n;
  const FLOW_KEY = coreEvmTransferFlowKey(platformRuntime.network.getCurrentNetwork(), SELF);

  // HyperEVM 读 / 提交前闸 / HL 写口的替身（真 `useCoreEvmTransfer` 经 funds io 读写它们）。
  let evmToken: () => Promise<unknown> = () => Promise.resolve(3n * 10n ** 18n);
  let gasPrice: () => Promise<bigint> = () => Promise.resolve(GWEI);
  let estimateGas = vi.fn((): Promise<bigint> => Promise.resolve(21_000n));
  let simulateLinkedTransfer = vi.fn((): Promise<"clear" | "reverts"> => Promise.resolve("clear"));
  let withdrawalGate = vi.fn(() =>
    Promise.resolve({
      coreDepositWalletPaused: false,
      usdcPaused: false,
      recipientBlacklisted: false,
    }),
  );
  let sendAsset = vi.fn((_params: unknown): Promise<unknown> => Promise.resolve({ status: "ok" }));

  beforeEach(() => {
    mocks.masterWallet = { address: SELF };
    // HYPE = HyperEVM gas token：元数据收录 + 账户快照里 1 HYPE ⇒ gas 余额就绪 1。
    spot.tokens = [PURR_META, UNLINKED_META, HYPE_META];
    spot.balances = [PURR_BALANCE, hypeBalance("1")];
    evmToken = () => Promise.resolve(3n * 10n ** 18n);
    gasPrice = () => Promise.resolve(GWEI);
    estimateGas = vi.fn((): Promise<bigint> => Promise.resolve(21_000n));
    simulateLinkedTransfer = vi.fn((): Promise<"clear" | "reverts"> => Promise.resolve("clear"));
    withdrawalGate = vi.fn(() =>
      Promise.resolve({
        coreDepositWalletPaused: false,
        usdcPaused: false,
        recipientBlacklisted: false,
      }),
    );
    sendAsset = vi.fn((_params: unknown): Promise<unknown> => Promise.resolve({ status: "ok" }));
    funds.io = {
      hyperEvm: {
        // EVM 侧 HYPE 1、PURR 3（18 位）。
        getBalance: () => Promise.resolve(10n ** 18n),
        readContract: (() => evmToken()) as never,
        getGasPrice: () => gasPrice(),
        estimateGas: () => estimateGas(),
      },
      simulateLinkedTransfer: () => simulateLinkedTransfer(),
      readHyperEvmWithdrawalGate: () => withdrawalGate(),
      exchange: { sendAsset: (params: unknown) => sendAsset(params) },
    };
  });

  /** 延后作答的 promise：测试手动 resolve / reject，模拟签名 / 闸读在途。 */
  function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  const FLOW_ASSET = {
    name: "PURR",
    displayName: "PURR",
    tokenIndex: 1,
    kind: "erc20" as const,
    systemAddress: PURR_ASSET.systemAddress.toLowerCase(),
    linkedContract: PURR_META.evmContract?.address.toLowerCase() ?? null,
    evmWeiDecimals: 18,
  };

  /** 经真 Flow store 把账户内划转推到「已发出」（ADR-0238）；`submittedAt` 决定 processing / slow 阈值。 */
  function seedSubmittedFlow(
    direction: "coreToEvm" | "evmToCore",
    { submittedAt = Date.now(), evmTxHash = null as `0x${string}` | null } = {},
  ) {
    const store = coreEvmTransferFlowStore.getState();
    store.begin(FLOW_KEY, { direction, asset: FLOW_ASSET, amount: "2", master: SELF });
    store.dispatch(FLOW_KEY, { type: "submitted", evmTxHash, submittedAt });
  }

  function arrival(txHash: string) {
    return { txHash, time: Date.now(), claimKey: txHash.toLowerCase() };
  }

  function storedFlow() {
    return coreEvmTransferFlowStore.getState().flows[FLOW_KEY];
  }

  /** 资产列表 → 详情 sheet（行来自 spot 账户帧的真投影，`assetId` = `coin-token`）。 */
  async function openDetailSheet(assetId = "PURR-1") {
    const screen = await renderScreen();
    await selectSubTab(screen.container, "assets");
    await press(screen.container, `portfolio-asset-${assetId}`);
    await settleSheets();
    await settleSpotReads();
    const detail = sheetHandle(screen.container, DETAIL_SHEET);
    const cleanup = async () => {
      await act(async () => screen.unmount());
    };
    return { screen, detail, cleanup };
  }

  /** 资产列表 → 详情 sheet → EVM ⇄ Core：详情关闭后接续呈现的划转 sheet（HyperEVM 读经 React Query 落地）。 */
  async function openTransfer(assetId = "PURR-1") {
    const { screen, detail, cleanup } = await openDetailSheet(assetId);
    await press(detail.container, "portfolio-asset-evm-transfer");
    await settleSheets();
    await settleSpotReads();
    expect(nativeSheetFake.sheet(DETAIL_SHEET).mounted).toBe(false);
    return { sheet: sheetHandle(screen.container, FLOW_SHEET), cleanup };
  }

  async function type(container: TestInstance, value: string) {
    await act(async () =>
      getByTestId(container, "core-evm-transfer-amount").props.onChangeText(value),
    );
    await settleSpotReads();
  }

  async function chooseDirection(container: TestInstance, direction: "coreToEvm" | "evmToCore") {
    await act(async () =>
      getByTestId(container, "core-evm-transfer-direction").props.onChange(direction),
    );
    await settleSpotReads();
  }

  async function confirm(container: TestInstance) {
    await press(container, "core-evm-transfer-confirm");
    await settleSpotReads();
  }

  function confirmButton(container: TestInstance) {
    const node = getByTestId(container, "core-evm-transfer-confirm");
    return { disabled: Boolean(node.props.disabled), label: texts(node).join("") };
  }

  describe("详情 sheet 入口闸（与 web 余额行同口径）", () => {
    function evmButton(container: TestInstance) {
      return Boolean(getByTestId(container, "portfolio-asset-evm-transfer").props.disabled);
    }

    it("已链接 + gas 余额就绪：accent 按钮可点，把 sheet 换成该 token 的划转 sheet", async () => {
      const { screen, detail, cleanup } = await openDetailSheet();

      expect(evmButton(detail.container)).toBe(false);
      expect(byTestId(detail.container, "portfolio-asset-evm-transfer-reason")).toBeUndefined();
      await press(detail.container, "portfolio-asset-evm-transfer");
      await settleSheets();
      const sheet = sheetHandle(screen.container, FLOW_SHEET);
      expect(textOf(sheet.container, "core-evm-transfer-title")).toBe("EVM Transfer · PURR");
      await cleanup();
    });

    it.each([
      [
        "未链接 HyperEVM",
        { balance: { coin: "GHOST", token: 9, total: "3", hold: "0", entryNtl: "0" } },
        "Token is not linked to HyperEVM",
      ],
      [
        "spot 元数据未收录",
        { balance: { coin: "NEW", token: 77, total: "3", hold: "0", entryNtl: "0" } },
        "Transfer metadata is unavailable",
      ],
      [
        // 行在列表里 ⇒ 账户快照已到过；gas 余额读不到只会来自元数据重拉后不再收录 gas token。
        "gas 余额读不到",
        { gasDelisted: true },
        "HyperEVM HYPE gas balance is unavailable",
      ],
    ] as const)("%s：置灰并说明原因，点按不拉起", async (_case, setup, reason) => {
      if ("balance" in setup) spot.balances = [...spot.balances, setup.balance];
      const { detail, cleanup } = await openDetailSheet(
        "balance" in setup ? `${setup.balance.coin}-${setup.balance.token}` : "PURR-1",
      );
      if ("gasDelisted" in setup) await gasTokenDelisted();

      expect(evmButton(detail.container)).toBe(true);
      expect(textOf(detail.container, "portfolio-asset-evm-transfer-reason")).toBe(reason);
      await press(detail.container, "portfolio-asset-evm-transfer");
      await settleSheets();
      expect(nativeSheetFake.sheet(FLOW_SHEET).mounted).toBe(false);
      expect(nativeSheetFake.sheet(DETAIL_SHEET).mounted).toBe(true);
      await cleanup();
    });

    // 「gas 余额首帧未到」与余额行同读一份 spot 账户帧：行在列表里时快照必已到过，该态从列表入口不可达。
    it("master wallet 未就绪：只置灰等待，不报不可用", async () => {
      mocks.masterWallet = null;
      const preparing = await openDetailSheet();
      expect(evmButton(preparing.detail.container)).toBe(true);
      expect(
        byTestId(preparing.detail.container, "portfolio-asset-evm-transfer-reason"),
      ).toBeUndefined();
      await preparing.cleanup();
    });
  });

  it("读源接线：资产取 spot 元数据、Core 额度 = 可用额、gas = Core HYPE、刷 spot；刷新失败不翻案", async () => {
    spot.balances = [PURR_BALANCE, hypeBalance("0.5")];
    // gas 价 3000 gwei ⇒ Spot→EVM 预估 0.6 HYPE，比 Core HYPE（0.5）多 0.1：缺额证明 gas 前置条件读的是 Core HYPE。
    gasPrice = () => Promise.resolve(3_000n * GWEI);
    const { sheet, cleanup } = await openTransfer();

    expect(getByTestId(sheet.container, "core-evm-transfer-direction").props.value).toBe(
      "coreToEvm",
    );
    // Core 额度 = PURR 可用额 12 − 2。
    expect(textOf(sheet.container, "core-evm-transfer-core-balance")).toBe("10.00000 PURR");
    await type(sheet.container, "1");
    expect(textOf(sheet.container, "core-evm-transfer-gas-error")).toBe(
      "Insufficient HYPE for gas. Missing 0.10000000 HYPE",
    );
    await cleanup();

    // 到账后刷 spot 账户；刷新失败不翻案：sheet 关着时照样 toast「成功」。
    spot.balances = [PURR_BALANCE, hypeBalance("1")];
    gasPrice = () => Promise.resolve(GWEI);
    mocks.refreshSpotAccount.mockClear();
    mocks.refreshSpotAccount.mockRejectedValueOnce(new Error("ws down"));
    const transfer = await openTransfer();
    await type(transfer.sheet.container, "1");
    await confirm(transfer.sheet.container);
    await act(async () => nativeSheetFake.sheet(FLOW_SHEET).userDismiss());
    await act(async () =>
      coreEvmTransferFlowStore
        .getState()
        .dispatch(FLOW_KEY, { type: "arrived", arrival: arrival(TX) }),
    );
    await settleSpotReads();
    expect(mocks.refreshSpotAccount).toHaveBeenCalledWith(SELF);
    expect(mocks.notify).toHaveBeenCalledWith("Transfer succeeded", "success");
    await transfer.cleanup();
  });

  it("余额行消失（转光）时保留资产身份、Core 额度按 0（EVM → Spot 照样可划）", async () => {
    const { sheet, cleanup } = await openTransfer();
    // 划转 sheet 开着时 PURR 行消失，gas（HYPE）行照旧。
    await pushSpotBalances([hypeBalance("1")]);

    expect(textOf(sheet.container, "core-evm-transfer-title")).toBe("EVM Transfer · PURR");
    expect(textOf(sheet.container, "core-evm-transfer-core-balance")).toBe("0.00000 PURR");
    await chooseDirection(sheet.container, "evmToCore");
    await type(sheet.container, "1");
    expect(byTestId(sheet.container, "core-evm-transfer-amount-error")).toBeUndefined();
    expect(confirmButton(sheet.container).disabled).toBe(false);
    await cleanup();
  });

  it("两侧余额同屏；EVM 侧读中印「…」、读不到印「—」，不臆造 0", async () => {
    const ready = await openTransfer();
    expect(textOf(ready.sheet.container, "core-evm-transfer-core-balance")).toBe("10.00000 PURR");
    expect(textOf(ready.sheet.container, "core-evm-transfer-evm-balance")).toBe("3.00000 PURR");
    await ready.cleanup();

    evmToken = () => new Promise<never>(() => undefined);
    const loading = await openTransfer();
    expect(textOf(loading.sheet.container, "core-evm-transfer-evm-balance")).toBe("…");
    await loading.cleanup();

    evmToken = () => Promise.reject(new Error("rpc down"));
    const missing = await openTransfer();
    expect(textOf(missing.sheet.container, "core-evm-transfer-evm-balance")).toBe("—");
    await missing.cleanup();
  });

  it("方向切换：默认 Spot → EVM；切到 EVM → Spot 清空金额、作废上一笔结果、按新方向重新报 gas，路线与 MAX 跟着换", async () => {
    // 上一笔被提交前闸挡下：方向切换要把这条「没发出」的结果作废。
    simulateLinkedTransfer.mockResolvedValueOnce("reverts");
    const { sheet, cleanup } = await openTransfer();

    expect(getByTestId(sheet.container, "core-evm-transfer-direction").props.value).toBe(
      "coreToEvm",
    );
    expect(textOf(sheet.container, "core-evm-transfer-route")).toBe(
      `HyperCore Spot → HyperEVM ${CHAIN_ID}`,
    );
    await type(sheet.container, "4");
    // Spot→EVM 报 gas = 固定 gas limit × gas 价，不估 EVM 交易。
    expect(textOf(sheet.container, "core-evm-transfer-gas")).toBe("0.00020000 HYPE");
    await confirm(sheet.container);
    expect(byTestId(sheet.container, "core-evm-transfer-error")).toBeDefined();
    estimateGas.mockClear();

    await chooseDirection(sheet.container, "evmToCore");
    expect(getByTestId(sheet.container, "core-evm-transfer-direction").props.value).toBe(
      "evmToCore",
    );
    expect(getByTestId(sheet.container, "core-evm-transfer-amount").props.value).toBe("");
    expect(byTestId(sheet.container, "core-evm-transfer-error")).toBeUndefined();
    // EVM→Spot 报 gas = 估这一笔 EVM 交易（金额空时按最小单位估）。
    expect(estimateGas).toHaveBeenCalled();
    expect(textOf(sheet.container, "core-evm-transfer-route")).toBe(
      `HyperEVM ${CHAIN_ID} → HyperCore Spot`,
    );

    // MAX = 来源侧（EVM）额度，ERC-20 不扣 gas。
    await press(sheet.container, "core-evm-transfer-max");
    expect(getByTestId(sheet.container, "core-evm-transfer-amount").props.value).toBe("3");
    await cleanup();
  });

  it("数量校验与 web 同文案：超额 / 非正 / 超出两侧可表示精度；空金额不报错只置灰", async () => {
    const { sheet, cleanup } = await openTransfer();
    const amountError = () => byTestId(sheet.container, "core-evm-transfer-amount-error");

    expect(amountError()).toBeUndefined();
    expect(confirmButton(sheet.container).disabled).toBe(true);

    await type(sheet.container, "11");
    expect(textOf(sheet.container, "core-evm-transfer-amount-error")).toBe(
      "Amount exceeds the source balance",
    );
    await type(sheet.container, "0");
    expect(textOf(sheet.container, "core-evm-transfer-amount-error")).toBe(
      "Enter a finite amount greater than zero",
    );
    await type(sheet.container, "1.123456");
    expect(textOf(sheet.container, "core-evm-transfer-amount-error")).toBe(
      "Amount cannot be represented on both Core and EVM without burning a decimal tail",
    );
    expect(confirmButton(sheet.container).disabled).toBe(true);

    await type(sheet.container, "1.5");
    expect(amountError()).toBeUndefined();
    expect(confirmButton(sheet.container).disabled).toBe(false);
    await cleanup();
  });

  it("gas 前置条件：来源侧 HYPE 不够付 gas 时给缺额、不可提交；预估 gas 读中 / 就绪各有显示", async () => {
    spot.balances = [PURR_BALANCE, hypeBalance("0.0001")];
    // 1.5 gwei × 200k ⇒ 0.0003 HYPE。
    gasPrice = () => Promise.resolve((3n * GWEI) / 2n);
    const { sheet, cleanup } = await openTransfer();
    await type(sheet.container, "1");

    expect(textOf(sheet.container, "core-evm-transfer-gas-error")).toBe(
      "Insufficient HYPE for gas. Missing 0.00020000 HYPE",
    );
    expect(textOf(sheet.container, "core-evm-transfer-gas")).toBe("0.00030000 HYPE");
    expect(confirmButton(sheet.container).disabled).toBe(true);
    await cleanup();

    spot.balances = [PURR_BALANCE, hypeBalance("1")];
    gasPrice = () => new Promise<never>(() => undefined);
    const loading = await openTransfer();
    expect(textOf(loading.sheet.container, "core-evm-transfer-gas")).toBe("Estimating gas…");
    await loading.cleanup();
  });

  it("提交：按方向与填写值过闸后发 sendAsset；签名中按钮置灰「Transferring…」、方向与金额锁定", async () => {
    const signing = deferred<unknown>();
    sendAsset.mockImplementationOnce(() => signing.promise);
    const { sheet, cleanup } = await openTransfer();
    await type(sheet.container, "1.5");
    await confirm(sheet.container);

    // ERC-20 Spot→EVM：先模拟到账 system tx（提交前闸），放行后 sendAsset 打到该资产的 system address。
    expect(simulateLinkedTransfer).toHaveBeenCalledTimes(1);
    expect(sendAsset).toHaveBeenCalledWith({
      destination: PURR_ASSET.systemAddress,
      sourceDex: "spot",
      destinationDex: "spot",
      token: PURR_ASSET.hyperliquidToken,
      amount: "1.5",
      fromSubAccount: "",
    });
    expect(storedFlow()?.stage).toBe("signing");

    expect(confirmButton(sheet.container)).toEqual({ disabled: true, label: "Transferring…" });
    await press(sheet.container, "core-evm-transfer-confirm");
    expect(sendAsset).toHaveBeenCalledTimes(1);
    await type(sheet.container, "2");
    expect(getByTestId(sheet.container, "core-evm-transfer-amount").props.value).toBe("1.5");
    await chooseDirection(sheet.container, "evmToCore");
    expect(getByTestId(sheet.container, "core-evm-transfer-direction").props.value).toBe(
      "coreToEvm",
    );
    await cleanup();
  });

  it("签名之后 Flow 接管：处理中替换表单，Close 只离开不结束 Flow；过阈值可 Stop tracking", async () => {
    seedSubmittedFlow("coreToEvm");
    const { sheet, cleanup } = await openTransfer();
    expect(byTestId(sheet.container, "core-evm-transfer-flow-processing")).toBeDefined();
    expect(byTestId(sheet.container, "core-evm-transfer-amount")).toBeUndefined();
    expect(byTestId(sheet.container, "core-evm-transfer-flow-end-tracking")).toBeUndefined();
    nativeSheetFake.autoSettle = false;
    await press(sheet.container, "core-evm-transfer-flow-close");
    expect(nativeSheetFake.sheet(FLOW_SHEET).dismissCalls).toBe(1);
    expect(storedFlow()?.stage).toBe("processing");
    await cleanup();

    nativeSheetFake.autoSettle = true;
    resetFundsStores();
    // 发出已超过结束阈值（15 分钟）仍未到账 ⇒ slow + 可结束跟踪。
    seedSubmittedFlow("coreToEvm", { submittedAt: Date.now() - 900_001 });
    const slow = await openTransfer();
    expect(byTestId(slow.sheet.container, "core-evm-transfer-flow-slow")).toBeDefined();
    expect(texts(slow.sheet.container)).toContain("Taking longer than usual");
    await press(slow.sheet.container, "core-evm-transfer-flow-end-tracking");
    expect(storedFlow()).toBeUndefined();
    await slow.cleanup();
  });

  it("已到账：回执（金额 / 路线 / HL 交易链接）；Done 结束 Flow 并关 sheet，New transfer 结束 Flow", async () => {
    const seedArrived = () => {
      seedSubmittedFlow("evmToCore", { evmTxHash: TX });
      coreEvmTransferFlowStore
        .getState()
        .dispatch(FLOW_KEY, { type: "arrived", arrival: arrival(TX) });
    };
    seedArrived();
    const { sheet, cleanup } = await openTransfer();

    expect(byTestId(sheet.container, "core-evm-transfer-confirm")).toBeUndefined();
    expect(texts(sheet.container)).toContain("2 PURR arrived in your HyperCore Spot balance.");
    expect(textOf(sheet.container, "core-evm-transfer-receipt-amount")).toBe("2 PURR");
    expect(textOf(sheet.container, "core-evm-transfer-receipt-route")).toBe(
      `HyperEVM ${CHAIN_ID} → HyperCore Spot`,
    );
    expect(byTestId(sheet.container, "core-evm-transfer-flow-tx-link")).toBeDefined();

    nativeSheetFake.autoSettle = false;
    await press(sheet.container, "core-evm-transfer-done");
    expect(storedFlow()).toBeUndefined();
    expect(nativeSheetFake.sheet(FLOW_SHEET).dismissCalls).toBe(1);
    await cleanup();

    // New transfer：结束 Flow、留在本 sheet 回到空表单。
    nativeSheetFake.reset();
    seedArrived();
    const again = await openTransfer();
    await press(again.sheet.container, "core-evm-transfer-new");
    expect(storedFlow()).toBeUndefined();
    expect(getByTestId(again.sheet.container, "core-evm-transfer-amount").props.value).toBe("");
    expect(nativeSheetFake.sheet(FLOW_SHEET).dismissCalls).toBe(0);
    await again.cleanup();
  });

  it("Spot→EVM 到账的 system tx 浏览器打不开：只给可复制的短 hash", async () => {
    seedSubmittedFlow("coreToEvm");
    coreEvmTransferFlowStore
      .getState()
      .dispatch(FLOW_KEY, { type: "arrived", arrival: arrival(TX) });
    const { sheet, cleanup } = await openTransfer();
    expect(texts(sheet.container)).toContain("2 PURR arrived in your HyperEVM wallet.");
    expect(textOf(sheet.container, "core-evm-transfer-tx-hash")).toBe("0xabcd…6789");
    await press(sheet.container, "core-evm-transfer-tx-copy");
    expect(mocks.setStringAsync).toHaveBeenCalledWith(TX);
    await cleanup();
  });

  it("提交前闸挡下：只说具体原因（什么都没发出）；ERC-20 Spot→EVM 展示 HL Caveats 风险说明", async () => {
    // USDC（CoreDepositWallet）Spot→EVM 与 HyperEVM 提现共用闸：Circle 暂停。
    spot.tokens = [PURR_META, UNLINKED_META, HYPE_META, USDC_META];
    spot.balances = [
      PURR_BALANCE,
      hypeBalance("1"),
      { coin: "USDC", token: 0, total: "50", hold: "0", entryNtl: "0" },
    ];
    withdrawalGate.mockResolvedValueOnce({
      coreDepositWalletPaused: true,
      usdcPaused: false,
      recipientBlacklisted: false,
    });
    const usdc = await openTransfer("USDC-0");
    await type(usdc.sheet.container, "1");
    await confirm(usdc.sheet.container);
    expect(textOf(usdc.sheet.container, "core-evm-transfer-error")).toBe(
      "Circle has paused USDC withdrawals to HyperEVM. Nothing was sent.",
    );
    expect(sendAsset).not.toHaveBeenCalled();
    expect(storedFlow()).toBeUndefined();
    await usdc.cleanup();

    // 普通 ERC-20：模拟到账 system tx 会 revert。
    simulateLinkedTransfer.mockResolvedValueOnce("reverts");
    const erc20 = await openTransfer();
    expect(byTestId(erc20.sheet.container, "core-evm-transfer-caveat")).toBeDefined();
    await type(erc20.sheet.container, "1");
    await confirm(erc20.sheet.container);
    expect(textOf(erc20.sheet.container, "core-evm-transfer-error")).toBe(
      "The token contract on HyperEVM would reject this transfer right now. Nothing was sent.",
    );
    expect(sendAsset).not.toHaveBeenCalled();
    await erc20.cleanup();
  });

  it("EVM→Spot 交易 revert 是确定失败；Spot→EVM 代币合约会拒绝则未核实，都不宣称成功", async () => {
    seedSubmittedFlow("evmToCore", { evmTxHash: TX });
    coreEvmTransferFlowStore
      .getState()
      .dispatch(FLOW_KEY, { type: "evmTxConfirmed", status: "reverted" });
    const failed = await openTransfer();
    expect(texts(failed.sheet.container)).toContain("Transfer failed on HyperEVM");
    // 壳网络有 HyperEVM 浏览器 ⇒ 用户 tx 给链接（无浏览器的网络退化为可复制短 hash，见下一用例的 system tx）。
    expect(textOf(failed.sheet.container, "core-evm-transfer-flow-tx-link")).toBe("0xabcd…6789 ↗");
    await failed.cleanup();

    resetFundsStores();
    seedSubmittedFlow("coreToEvm");
    coreEvmTransferFlowStore
      .getState()
      .dispatch(FLOW_KEY, { type: "arrivalHeld", arrival: arrival(TX) });
    const unverified = await openTransfer();
    expect(texts(unverified.sheet.container)).toContain("Transfer may have failed on HyperEVM");
    await press(unverified.sheet.container, "core-evm-transfer-done");
    expect(storedFlow()).toBeUndefined();
    await unverified.cleanup();
  });

  it("签名 / 到账期间关掉 sheet：结论改由 toast 告知（到账 / 未核实 / 闸挡下）", async () => {
    const outcomes = [
      ["arrived", "Transfer succeeded", "success"],
      [
        "unverified",
        "Transfer may have failed on HyperEVM. Check your HyperEVM balance before transferring again.",
        "warning",
      ],
      [
        "gateUnreadable",
        "We couldn't check HyperEVM before sending. Nothing was sent — try again in a moment.",
        "error",
      ],
    ] as const;
    for (const [outcome, message, severity] of outcomes) {
      resetFundsStores();
      nativeSheetFake.reset();
      mocks.notify.mockClear();
      // 闸读在途（读不到 = 按关着处理）；其余两档闸放行、HL 受理后等到账结论。
      const gate = deferred<"clear" | "reverts">();
      if (outcome === "gateUnreadable")
        simulateLinkedTransfer.mockImplementationOnce(() => gate.promise);
      const { sheet, cleanup } = await openTransfer();
      await type(sheet.container, "1");
      await confirm(sheet.container);

      await act(async () => nativeSheetFake.sheet(FLOW_SHEET).userDismiss());
      await act(async () => {
        if (outcome === "gateUnreadable") gate.reject(new Error("rpc down"));
        else
          coreEvmTransferFlowStore.getState().dispatch(FLOW_KEY, {
            type: outcome === "arrived" ? "arrived" : "arrivalHeld",
            arrival: arrival(TX),
          });
      });
      await settleSpotReads();

      expect(mocks.notify).toHaveBeenCalledWith(message, severity);
      await cleanup();
    }
  });

  it("sheet 开着时不发 toast（结果由 sheet 内联呈现）", async () => {
    const { sheet, cleanup } = await openTransfer();
    await type(sheet.container, "1");
    await confirm(sheet.container);
    expect(sendAsset).toHaveBeenCalledTimes(1);

    expect(mocks.notify).not.toHaveBeenCalled();
    await cleanup();
  });

  it("表单开出来后钉住：签名中 gas 余额掉线不卸载表单，只置灰提交并说明原因", async () => {
    const signing = deferred<unknown>();
    sendAsset.mockImplementationOnce(() => signing.promise);
    const { sheet, cleanup } = await openTransfer();
    await type(sheet.container, "1");
    await confirm(sheet.container);
    expect(confirmButton(sheet.container).label).toBe("Transferring…");

    await gasTokenDelisted();

    expect(byTestId(sheet.container, "core-evm-transfer-amount")).toBeDefined();
    expect(textOf(sheet.container, "core-evm-transfer-unavailable")).toBe(
      "HyperEVM HYPE gas balance is unavailable",
    );
    expect(byTestId(sheet.container, "core-evm-transfer-blocked")).toBeUndefined();

    // 钱包拒签（确定没发出）⇒ 签名结束、留在表单；入口闸不就绪 ⇒ 改了金额也不可提交。
    await act(async () => signing.reject(Object.assign(new Error("rejected"), { code: 4001 })));
    await settleSpotReads();
    await type(sheet.container, "2");
    expect(getByTestId(sheet.container, "core-evm-transfer-amount").props.value).toBe("2");
    expect(confirmButton(sheet.container).disabled).toBe(true);
    await cleanup();
  });

  it("提交本身抛错（拿不到结果）：sheet 内联给安全重试提示，不静默", async () => {
    const { sheet, cleanup } = await openTransfer();
    await type(sheet.container, "1");
    funds.exchangeFactoryThrows = true;
    await confirm(sheet.container);

    expect(textOf(sheet.container, "core-evm-transfer-error")).toBe(
      "Transfer failed. Nothing was sent — review balances and retry.",
    );
    expect(texts(sheet.container).join(" ")).not.toContain("exchange unavailable");
    expect(sendAsset).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
    await cleanup();
  });

  it("读中 / 读失败可重试 / 入口闸挡下：三态各有说明，不出表单", async () => {
    // 真 hook 下 gas 余额未到时入口闸本身置灰，「读中」只会出现在放行之后：按下后、划转 sheet
    // 首帧前 spot 元数据重读且未落地（替身逐步推进详情关闭）。
    const loadingDetail = await openDetailSheet();
    nativeSheetFake.autoSettle = false;
    await press(loadingDetail.detail.container, "portfolio-asset-evm-transfer");
    requireSpotRuntime().info.getSpotMetadataDto = () => new Promise<never>(() => undefined);
    await act(async () => {
      void spotQueryClient?.resetQueries();
    });
    await settleSpotReads();
    await act(async () => nativeSheetFake.sheet(DETAIL_SHEET).completeDismiss());
    await settleSheets();
    const loadingSheet = sheetHandle(loadingDetail.screen.container, FLOW_SHEET);
    expect(byTestId(loadingSheet.container, "core-evm-transfer-loading")).toBeDefined();
    expect(byTestId(loadingSheet.container, "core-evm-transfer-amount")).toBeUndefined();
    await loadingDetail.cleanup();
    nativeSheetFake.reset();

    // 快照已到（gas 就绪、按钮可点）后账户读连续失败：读失败态盖过表单。
    spot.account = "ready";
    const failedDetail = await openDetailSheet();
    await accountReadsFail();
    await press(failedDetail.detail.container, "portfolio-asset-evm-transfer");
    await settleSheets();
    const failed = {
      sheet: sheetHandle(failedDetail.screen.container, FLOW_SHEET),
      cleanup: failedDetail.cleanup,
    };
    expect(textOf(failed.sheet.container, "core-evm-transfer-balance-unavailable")).toBe(
      "Your balances could not be loaded. Try again.",
    );
    await press(failed.sheet.container, "core-evm-transfer-balance-unavailable-retry");
    expect(mocks.refreshSpotAccount).toHaveBeenCalled();
    await failed.cleanup();

    // 按钮可点之后 gas 余额才掉线：sheet 内说明原因而不是给一张签不出的表单。
    // 闸在按下时放行，详情离场期间（划转 sheet 首帧渲染前）gas 余额掉线：替身逐步推进关闭。
    const { screen, detail, cleanup } = await openDetailSheet();
    nativeSheetFake.autoSettle = false;
    await press(detail.container, "portfolio-asset-evm-transfer");
    await gasTokenDelisted();
    await act(async () => nativeSheetFake.sheet(DETAIL_SHEET).completeDismiss());
    await settleSheets();
    const sheet = sheetHandle(screen.container, FLOW_SHEET);
    expect(textOf(sheet.container, "core-evm-transfer-blocked")).toBe(
      "HyperEVM HYPE gas balance is unavailable",
    );
    await cleanup();
  });
});
