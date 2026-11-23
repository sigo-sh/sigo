// 底部 Positions / Open Orders 面板（issue 06）—— tabbed + 计数 + History + 全部平仓（→ position-close-all）。
// 复用 @sigla/perps `.`門 读切片（与 Account tab 同源）：usePerpsOpenPositions（全 DEX 持仓，含 HIP-3）/
// useOpenOrders/useMarkPrice/保证金视图读模型。行内写操作平仓/反手/调保证金/全部平仓已接通（止盈止损仍 stub）。
import { useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import { useTradingWriteEntryAction } from "@sigla/account";
import {
  useActiveMarket,
  useAllPerpMarkets,
  useMarkPrice,
  useMarkPriceFreshness,
  useOpenOrders,
  usePerpsOpenPositions,
  useTradeCapacityPrefetch,
  useTwapStates,
  type AccountSummary,
  type Order,
  type PerpMarket,
  type Position,
  type PositionShareSnapshot,
} from "@sigla/perps";
import {
  getPositionTpslSummary,
  pnlCellDisplay,
  positionFundingCells,
  positionMarginView,
  positionShareSnapshotOf,
  selectPerpMarket,
} from "@sigla/perps/shell";
import { usePerpCollateralSymbol, type TwapMarketMaps } from "@sigla/portfolio";
import { indexSpotMarketsByCoin, projectTwapActivityRows } from "@sigla/portfolio/shell";
import {
  formatOfficialQuote,
  worstFreshness,
  type Address,
  type FeedFreshness,
} from "@sigla/shared-kernel";
import { useSpotMarkets } from "@sigla/spot";
import type { ActiveLiveDeployment } from "@sigla/strategy";
import {
  setPositionSizeUnit,
  useHideBalances,
  usePositionSizeUnit,
  useSkipReverseConfirm,
} from "@sigla/trade-settings";

import { maskBalance } from "../../../platform/format/maskPnl";
import { trendTone } from "../../../platform/format/signedTone";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { FreshnessMark } from "../../../platform/realtime/FreshnessMark";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  CardButton,
  EmptyState,
  GridCell,
  Icon,
  LineTabs,
  SignedText,
  SwipeTabs,
  Tag,
  toneClass,
  useSheetWith,
  type SwipeTabSpec,
} from "../../../ui";
import { CheckRow } from "../CheckRow";
import { OpenOrdersSection } from "../OpenOrdersSection";
import { StrategySection } from "../StrategySection";
import { PanelBulkActionButton, PanelHistoryLink, PanelRail } from "../TradePanelRail";
import { useTwapTerminateActions } from "../twapTerminateActions";
import { useActiveChases } from "../useActiveChases";
import { useCancelSheetOnIdentityChange } from "../useCancelSheetOnIdentityChange";
import { useMobileCancelFeedback } from "../useMobileCancelFeedback";
import { useOpenOrdersProjection } from "../useOpenOrdersProjection";
import { CardMarketTitle } from "./CardMarketTitle";
import { PositionActionSheet } from "./PositionActionSheet";
import { usePositionSheetTargetGuard, type PositionSheetSubject } from "./positionSheetTarget";
import { useMobileOrderSubmit, type MobileOrderSubmit } from "./useMobileOrderSubmit";

type Tab = "positions" | "orders" | "strategy";

/**
 * 面板的嵌入宿主（SIGLA-1064）：同一份卡片 / 动作装配，按宿主只换「外壳」，不复制卡片。
 *   · `trade`   —— Trade 屏底部：横滑 `SwipeTabs`（各面撑最小高度）+ Strategy 面 + History 入口 +
 *                  「Hide other markets」（相对当前交易市场过滤）。
 *   · `account` —— Account · Perps 子视图（设计稿 `MPerpsTab`）：只点按切换的 `LineTabs`（父屏子 tab
 *                  已是横滑 pager，SIGLA-1097；这里再嵌一层 pager 就是两层抢同一横轴）、只 Positions / Open Orders 两面、内容自然高度
 *                  （外层子视图 ScrollView 负责滚动）；没有「当前交易市场」语境，故不出 active-market 过滤。
 */
export type PositionsOrdersPanelEmbed = "trade" | "account";

// 反手直接提交（skip「不再提示」路径，不弹 ReverseSheet）：ref 重入守卫防快速双击发两笔 2×size 反向单
// （skip 路径无 sheet 按钮 disabled / dismissing ref 兜底）。抽出组件体外：React Compiler 不支持组件体内
// async+try/finally，内联会令整组件 bail；pending 反馈走 ensureReady builderFee notify + 结果 toast。
async function reverseDirect(
  guard: { current: boolean },
  submit: MobileOrderSubmit,
  position: Position,
  market: PerpMarket,
  mid: string | undefined,
): Promise<void> {
  if (guard.current) return;
  guard.current = true;
  try {
    await submit.submitReverse({ position, market, mid });
  } finally {
    guard.current = false;
  }
}

function PositionCard({
  position,
  market,
  account,
  orders,
  hideBalances,
  dexFreshness,
  last,
  onTpSl,
  onClose,
  onAdjustMargin,
  onReverse,
  onSelectMarket,
  onAdjustLeverage,
  onShare,
}: {
  position: Position;
  market: PerpMarket;
  account: AccountSummary;
  /** 算行内 TP/SL 摘要用（`getPositionTpslSummary`，与 web Positions 表同源）。 */
  orders: ReadonlyArray<Order>;
  /** 共享隐私偏好（ADR-0137）：遮本卡金额格（PnL/ROE、USDC 规模、保证金、资金费）的数值与方向色，价格/数量/杠杆等格不受影响。 */
  hideBalances: boolean;
  /** 本仓所属 DEX 的持仓帧新鲜度（逐 DEX，ADR-0324）；与 mark 新鲜度取最差态渲染（PnL = mark × 持仓）。 */
  dexFreshness: FeedFreshness;
  /** 列表末行不画分隔线。 */
  last: boolean;
  /** 打开止盈止损 sheet。 */
  onTpSl: () => void;
  /** 打开统一平仓 sheet（内含 Market/Limit 切换）。 */
  onClose: () => void;
  onAdjustMargin: (markPx: string | undefined) => void;
  /** 反手：传当前 mid（skip 直接提交时用；非 skip 走 sheet 内重取，mid 可忽略）。 */
  onReverse: (mid: string | undefined) => void;
  /** 切到入口交出的市场（父级转给 canonical `selectMarket`）。 */
  onSelectMarket: (coin: string) => void;
  /** 打开本行市场的 Adjust Leverage sheet（不切 active market、不动下单区）。 */
  onAdjustLeverage: () => void;
  /** 分享本行战绩：卡面快照在点击那一刻就地冻结后交出（ADR-0099）。 */
  onShare: (snapshot: PositionShareSnapshot) => void;
}) {
  const colors = useThemeColors();
  const { t, i18n } = useLingui();
  const demand = useScreenDemand();
  const markPx = useMarkPrice(position.coin, demand);
  const freshness = worstFreshness(dexFreshness, useMarkPriceFreshness(position.coin));
  const fresh = freshness === "fresh";
  const view = positionMarginView({ position, market, account, markPrice: markPx });
  const pnl = view ? pnlCellDisplay(view) : undefined;
  // 累计资金费只吃账户快照里的该仓 `cumFunding.sinceOpen`——与 mark / 当前选中市场无关，
  // 故不与 `view` 同生共死（mark 未到的行照样出值）。
  const funding = positionFundingCells(position.cumFunding).sinceOpen;
  // 口径对齐设计稿（`https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/src/screen-positions.jsx` 的 `PositionCard`）：
  // 杠杆徽标为「模式全称 + 倍数」——`Isolated 20×` / `Cross 10×`。
  const marginModeLabel = position.isIsolated ? t`Isolated` : t`Cross`;
  // Size 格展示单位（全部持仓卡共享的持久化偏好，与下单区 `orderSizeUnit` 互不联动）：
  // base = 币数；quote = 该持仓所属 dex 的抵押币符号（主 DEX 恒 USDC，HIP-3 dex 可为其他抵押币，
  // SIGLA-1312；multiverse 未就绪时临时退回 USDC 占位，与改动前行为一致，解析到即刷新成真实符号）。
  const sizeUnit = usePositionSizeUnit();
  const collateralSymbol = usePerpCollateralSymbol(market, demand);
  const sizeUnitLabel = sizeUnit === "base" ? position.coin : (collateralSymbol ?? "USDC");
  const sizeText =
    sizeUnit === "base"
      ? market.formatSizeFormatted(position.absSize)
      : view
        ? maskBalance(formatOfficialQuote(view.notional), hideBalances)
        : "—";
  // 「调保证金」仅逐仓**且有锁定保证金**的行可用——cross 保证金账户级共享、无单仓加减语义，
  // 零值行本身渲 `—`，给入口等于让人去编辑一个不存在的量（同 web 门控）。
  const canAdjustMargin = position.isIsolated && !position.marginUsed.isZero();
  // 行内 TP/SL 摘要：整仓 TP/SL 优先；无整仓时退化到该腿第一笔固定单价格。多笔固定单的
  // 计数汇总（web `PositionTpslCellSummary` 的完整分支）不在此复刻——本卡「TP/SL」按钮
  // 已经打开管理 sheet，这一格只做设计稿要的价格对预览，不是管理入口。
  const tpsl = getPositionTpslSummary(orders, position.coin, market);
  const tpText = tpsl.wholeTp ?? tpsl.fixedOrders.find((o) => o.kind === "tp")?.triggerPrice;
  const slText = tpsl.wholeSl ?? tpsl.fixedOrders.find((o) => o.kind === "sl")?.triggerPrice;

  return (
    <View className={`py-3.5 ${last ? "" : "border-b border-hair"}`}>
      {/* 头部：名称 + 分享 / 方向与杠杆 tag ｜ 右上大号盈亏 + ROE%（设计稿此卡无 coin 图标，与挂单/TWAP 卡不同） */}
      <View className="mb-3 flex-row items-center justify-between">
        <View>
          <View className="flex-row items-center gap-1.5">
            {/* 市场身份 = canonical 切市场入口：落到 perps 唯一 active-market 写入口（`selectPerpMarket`；顶部
                Market Picker 经 `openTradeTarget`、Markets 列表直接调，最终都是它）。同币 no-op 由该 store
                的中央等值 guard 兜，卡片不复制 active-coin 判断；热区只圈市场名，tag 与动作区不进导航语义。
                控件与挂单 / TWAP 卡共用（SIGLA-512），三张卡的 a11y 名与热区不再各写一份。 */}
            <CardMarketTitle
              coin={position.coin}
              market={market}
              testID={`position-market-${position.coin}`}
              onSelectMarket={onSelectMarket}
            />
            {/* 分享入口（SIGLA-508，镜像 web Positions 的 PnL 单元格分享图标）：**读路径**，不过统一
                写入口门——晒战绩不需要开启交易。快照在这一刻就地构造（吃本行 render 闭包里的 mark/view）
                后即冻结，sheet 零订阅。隐私模式与 PnL/ROE 同进退：hideBalances 开着时入口连同数值一起消失，
                不给旁路泄露方向的机会。位置照设计稿贴市场名右侧：左侧不扩 hitSlop——市场名已四面扩 8，
                再叠会在同一条带里抢点击；14 图标 + 上下各 15 / 右 30 凑够 44pt 触控目标。 */}
            {!hideBalances && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={i18n._(
                  msg({ message: `Share ${ph({ market: market.displayName })} position` }),
                )}
                hitSlop={{ top: 15, bottom: 15, left: 0, right: 30 }}
                onPress={() =>
                  onShare(positionShareSnapshotOf({ position, market, account, markPrice: markPx }))
                }
                testID={`position-share-${position.coin}`}
                className="active:opacity-60"
              >
                <Icon name="share-outline" size={14} color={colors.text3} />
              </Pressable>
            )}
          </View>
          <View className="mt-0.5 flex-row gap-1.5">
            <Tag tone={position.isLong ? "up" : "down"}>{position.isLong ? t`Long` : t`Short`}</Tag>
            {/* 杠杆/保证金模式徽标 = 本行市场的 Adjust Leverage 入口（SIGLA-510，镜像 web
                Positions 的行内 `5x`）：目标 coin 逐行绑死，打开编辑器不切 active market。
                hitSlop 不向上扩——正上方的切市场入口已向下扩 8（SIGLA-507），两个热区
                再叠就会在同一条 8px 带里抢同一次点击；左右下三面照常扩。 */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={i18n._(
                msg({ message: `Adjust leverage for ${ph({ market: market.displayName })}` }),
              )}
              hitSlop={{ top: 0, bottom: 8, left: 8, right: 8 }}
              onPress={onAdjustLeverage}
              testID={`position-leverage-${position.coin}`}
              className="self-start active:opacity-60"
            >
              <Tag>{`${marginModeLabel} ${position.leverage}×`}</Tag>
            </Pressable>
          </View>
        </View>
        {/* 遮罩态只出一行掩码：ROE 行同样是盈亏，留着百分比等于没遮；颜色由 SignedText 的 masked 转主文字色
            （`—` 无 mark、算不出盈亏占着 neutral 弱化色，两者不能同色）。 */}
        <FreshnessMark freshness={freshness}>
          <View className="items-end" testID={`position-pnl-${position.coin}`}>
            <SignedText
              size="lg"
              mono
              tone={pnl === undefined || !fresh ? "neutral" : trendTone(pnl.tone)}
              text={pnl?.text ?? "—"}
              masked={hideBalances && pnl !== undefined}
            />
            {pnl && !hideBalances && (
              <View className="flex-row items-baseline gap-1">
                {/* `pnl.roeText` 自带外层括号（表格单元格用法），这里对齐设计稿改成
                  「色号百分比 + 灰字 ROE」两段式，故剥掉括号只取数值。 */}
                <SignedText
                  size="sm"
                  mono
                  weight="semibold"
                  tone={fresh ? trendTone(pnl.tone) : "neutral"}
                  text={pnl.roeText.slice(1, -1)}
                />
                <Text className="text-caption font-semibold text-text-3">{t`ROE`}</Text>
              </View>
            )}
          </View>
        </FreshnessMark>
      </View>

      {/* 数值网格（设计稿 3×2）：规模(⇄单位) / 保证金(⊕) / 累计资金费 ｜ 开仓价 / 标记价 / 强平价；
          第 3 列右对齐，其余左对齐 */}
      <FreshnessMark freshness={freshness} icon={false}>
        <View className="flex-row flex-wrap">
          <GridCell
            label={i18n._(msg({ message: `Size (${ph({ unit: sizeUnitLabel })})` }))}
            labelTrailing={<Icon name="swap-horizontal" size={11} color={colors.mutedForeground} />}
            value={sizeText}
            onPress={() => setPositionSizeUnit(sizeUnit === "base" ? "quote" : "base")}
            accessibilityLabel={t`Switch position size unit`}
            testID={`position-size-${position.coin}`}
          />
          {/* 保证金取 HL 权威 `marginUsed`（逐仓权益，随 mark 逐 tick 变、含未实现盈亏），
            与 web 壳、官方 HL 及同卡的调保证金 sheet 同源；`view.initialMargin` 是入场价派生的
            ROE 分母，不是这一格的量（SIGLA-725）。格式化走持仓展示契约（HALF_UP，SIGLA-224），
            默认的 quote FLOOR 会让半位恒偏小一分。零值降级 — 与 web 壳同口径。
            可调时照设计稿 label 后挂实心 ⊕、整格即热区。 */}
          <GridCell
            label={t`Margin`}
            labelTrailing={
              canAdjustMargin ? (
                <View
                  className="h-[13px] w-[13px] items-center justify-center rounded-full"
                  style={{ backgroundColor: colors.mutedForeground }}
                  testID={`position-adjust-margin-${position.coin}`}
                >
                  <Icon name="add" size={11} color={colors.background} />
                </View>
              ) : undefined
            }
            value={
              position.marginUsed.isZero()
                ? "—"
                : maskBalance(`$${formatOfficialQuote(position.marginUsed)}`, hideBalances)
            }
            onPress={canAdjustMargin ? () => onAdjustMargin(markPx) : undefined}
            accessibilityLabel={canAdjustMargin ? t`Adjust margin` : undefined}
            testID={`position-margin-${position.coin}`}
          />
          {/* 累计资金费**金额**（非费率）——与 chart 面的 `Funding`（费率）同词不同义，故分 msgctxt。
            已收/已付的钱属 Hide balances 辖域（同 web Positions，SIGLA-1036）：遮值同时转中性色。 */}
          <GridCell
            label={t({ message: "Funding", context: "position-funding" })}
            value={maskBalance(funding.text, hideBalances)}
            tone={hideBalances ? undefined : trendTone(funding.tone)}
            align="right"
            testID={`position-funding-${position.coin}`}
          />
          <GridCell
            label={t`Entry Price`}
            value={`$${market.formatOfficialPriceFormattedForDisplay(position.entryPrice, position.entryPrice)}`}
          />
          <GridCell
            label={t`Mark Price`}
            value={
              markPx ? `$${market.formatOfficialPriceFormattedForDisplay(markPx, markPx)}` : "—"
            }
          />
          <GridCell
            label={t`Liq. Price`}
            value={
              position.liquidationPrice
                ? `$${market.formatOfficialPriceFormattedForDisplay(position.liquidationPrice, position.liquidationPrice)}`
                : "—"
            }
            tone={position.liquidationPrice ? "short" : "neutral"}
            align="right"
          />
          {/* 行内 TP/SL：设计稿仅在有 TP 或 SL 时渲这一通栏，点整行进 TP/SL 管理 sheet；
            两者皆无时入口只剩底部「TP/SL」按钮。 */}
          {(tpText !== undefined || slText !== undefined) && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t`Edit TP/SL`}
              onPress={onTpSl}
              testID={`position-tpsl-${position.coin}`}
              className="w-full flex-row items-center gap-1.5 py-1 active:opacity-60"
            >
              <Text className="font-normal text-label text-text-3">{t`TP/SL`}</Text>
              <Text className="text-label font-mono-semibold">
                <Text className={toneClass(tpText ? "long" : "neutral")}>
                  {tpText ? `$${tpText}` : "—"}
                </Text>
                <Text className="text-text-3">{" / "}</Text>
                <Text className={toneClass(slText ? "short" : "neutral")}>
                  {slText ? `$${slText}` : "—"}
                </Text>
              </Text>
              <Icon name="pencil" size={12} color={colors.mutedForeground} />
            </Pressable>
          )}
        </View>
      </FreshnessMark>

      {/* 动作区：3 满宽按钮（市价/限价平仓已合并为单一「平仓」→ 统一 CloseSheet；调保证金在保证金格 ⊕） */}
      <View className="mt-[13px] flex-row gap-2">
        <CardButton
          label={t({ message: "Close", context: "position-action" })}
          onPress={onClose}
          testID={`pos-close-${position.coin}`}
        />
        <CardButton label={t`Reverse`} onPress={() => onReverse(markPx)} />
        <CardButton label={t`TP/SL`} onPress={onTpSl} />
      </View>
    </View>
  );
}

const NO_LIVE_DEPLOYMENTS: ReadonlyArray<ActiveLiveDeployment> = [];

export function PositionsOrdersPanel({
  address,
  embed = "trade",
  onSelectMarket: onSelectMarketProp,
  liveDeployments = NO_LIVE_DEPLOYMENTS,
}: {
  address: Address | undefined;
  embed?: PositionsOrdersPanelEmbed;
  /** 名下活跃的实盘策略部署（SIGLA-2055）：Strategy 面在算法单后列出、计数含它们；交易屏传，Account 宿主不传。 */
  liveDeployments?: ReadonlyArray<ActiveLiveDeployment>;
  /**
   * 点持仓 / 永续挂单卡市场名的去向。缺省 = canonical 写入口 `selectPerpMarket`（Trade 屏原地切市场）；
   * 不在 Trade 屏的宿主（Account）传「选市场 + 跳交易页」。
   */
  onSelectMarket?: (coin: string) => void;
}) {
  const onSelectMarket = onSelectMarketProp ?? selectPerpMarket;
  const { t, i18n } = useLingui();
  const isTradeEmbed = embed === "trade";
  const [tab, setTab] = useState<Tab>("positions");
  // 全 DEX 持仓（SIGLA-1076）：主 DEX 摘要看不到 HIP-3 仓位；逐行带所属 DEX 账户切片。
  const { data: openPositions, freshnessOfDex } = usePerpsOpenPositions(address, useScreenDemand());
  // 挂单区自带读装配：跨 Perps / Spot / Outcomes 的行 + 偏好驱动的过滤排序（SIGLA-513）。
  // 徽标计数、Cancel All 入口与列表共用它返回的同一份可见投影。
  const openOrders = useOpenOrdersProjection(address);
  const { data: twaps } = useTwapStates(address, useScreenDemand());
  // 持仓卡行内 TP/SL 摘要用——perps 原生 Order[]，与 web `PositionsView` 同源（`useOpenOrders`
  // + `getPositionTpslSummary`），不复用上面 `openOrders` 那份跨 Perps/Spot/Outcomes 的投影
  // （类型不同：那份是 portfolio 归一化行，喂不进 perps 的选择器）。
  const { data: tpslOrders } = useOpenOrders(address, useScreenDemand());
  // 全 multiverse（SIGLA-1313）：TWAP 母单可能挂在 HIP-3 DEX，主 DEX 市场集合会把它 join 丢掉。
  const { markets } = useAllPerpMarkets();
  // twapStates 是用户级全品类（perps + spot 母单同流）：Strategy 面要把 spot 母单也展示对，
  // 市场 join 必须带 spot 市场表，不能只拿 perp map（SIGLA-1222 的 bug 来源）。
  const { markets: spotMarkets } = useSpotMarkets(useScreenDemand());
  const entryAction = useTradingWriteEntryAction();
  const prefetchTradeCapacity = useTradeCapacityPrefetch();
  // 行内动作与批量动作的 sheet 归本面板（ADR-0233，`PositionActionSheet`）。地址一变即收起：
  // 旧账户的平仓 / 改杠杆 / 撤单确认不得在新账户上下文里继续提交。
  const actionSheet = useSheetWith<PositionSheetSubject>();
  useCancelSheetOnIdentityChange(actionSheet.controller, address ?? "");
  // 目标持仓在 sheet 开着时被平掉 / 转全仓 ⇒ 收起，旧仓位不得继续提交（与卡片同一份持仓帧）。
  usePositionSheetTargetGuard(actionSheet, openPositions);
  const openActionSheet = (subject: PositionSheetSubject) => {
    void actionSheet.present(subject);
  };
  // 写动作入口：先过统一写入口门（登录 / 交易授权），放行才呈现 sheet。
  const openGatedActionSheet = (subject: PositionSheetSubject) => {
    void entryAction.run().then((outcome) => {
      if (outcome.ran) openActionSheet(subject);
    });
  };

  // 反手：勾「不再提示」后入口直接提交（不弹 ReverseSheet），否则 navigate 到 position-reverse。提交编排见 reverseDirect。
  const submit = useMobileOrderSubmit();
  // 终止 TWAP：hook 不能在 map 里调，故取 action factory 按行现折；mutation、门与
  // 逐行 pending 全在 action 内（ADR-0108，与 web 挂单表同源）。逐行撤单的三个 context
  // 工厂在 OpenOrdersSection 内取（那里才知道每行归谁）。
  const cancelFeedback = useMobileCancelFeedback();
  const terminateActionFor = useTwapTerminateActions();
  const skipReverseConfirm = useSkipReverseConfirm();
  // 共享持久化偏好，与 Portfolio 屏的 👁 同源——两处任一切换，已挂载的另一处立即跟随。
  const hideBalances = useHideBalances();
  const reversingRef = useRef(false);

  const byCoin = new Map(markets.map((m) => [m.coin, m]));
  const allPositions = openPositions ?? [];
  // 「只看当前市场」（SIGLA-774，稿的 Hide other markets）——**只管持仓区**。挂单区早已有
  // `Market: Active` 过滤（account-activity 共享偏好，跨面持久化、带筛选栏），在那边再挂一个
  // 语义重合的开关就是第二个真相源；持仓区则至今没有任何按市场过滤的手段，这才是真缺口。
  // 纯视图态不持久化：它回答的是「我现在想看什么」，不是交易偏好；跨会话记住会让用户下次
  // 打开以为仓位丢了。
  // 非 Trade 宿主没有「当前交易市场」语境：基准置空，两处过滤入口随之自然不出现。
  const tradeActiveMarket = useActiveMarket();
  const activeMarket = isTradeEmbed ? tradeActiveMarket : undefined;
  const [onlyActiveMarket, setOnlyActiveMarket] = useState(false);
  const positions =
    onlyActiveMarket && activeMarket !== undefined
      ? allPositions.filter((p) => p.position.coin === activeMarket.coin)
      : allPositions;
  // Account 宿主是 Perps 子视图：挂单只列永续行（spot / outcome 挂单不属这一视图，Cancel all 同口径）。
  const visibleOrders = isTradeEmbed
    ? openOrders.projection.visibleRows
    : openOrders.projection.visibleRows.filter((row) => row.type === "perps");
  const activeTwaps = twaps ?? [];
  // Strategy 面的市场投影：复用与 History/Vault 同一条 `projectTwapActivityRows`（本面只要 active，
  // history/fills 传空数组零成本），壳不再自己按 coin 分类/查表（SIGLA-1222）。
  const twapMarketMaps: TwapMarketMaps = {
    perpByCoin: byCoin,
    spotByCoin: indexSpotMarketsByCoin(spotMarkets),
  };
  const twapActiveRows = projectTwapActivityRows(
    { active: activeTwaps, history: [], fills: [] },
    twapMarketMaps,
    i18n.locale ?? "en-US",
  ).active;
  // 活跃 Chase 与 TWAP 同属「策略」：账户级，perps / spot 会话合计（与 web Chase 页签同源）。
  const activeChases = useActiveChases();
  const strategyCount = activeTwaps.length + activeChases.length + liveDeployments.length;

  // 过滤入口只在有持仓可筛时出现：没行可筛时它是个无意义的勾。
  const onlyActiveMarketCheck =
    allPositions.length > 0 && activeMarket !== undefined ? (
      <CheckRow
        testID="positions-only-active-market"
        on={onlyActiveMarket}
        label={i18n._(msg`Hide other markets`)}
        onToggle={() => setOnlyActiveMarket((prev) => !prev)}
      />
    ) : null;

  // 挂单区的同款过滤——与持仓区对称：纯视图态、不持久化，不碰 `openOrders` 那份跨屏共享的
  // 持久化偏好（Type/Side/Market 筛选条，History 屏那份），否则会把用户在 History 里选好的
  // 具体市场悄悄覆盖掉。勾选只保留永续行：spot/outcome 行没有可比的 coin，天然算「其它符号」。
  const [onlyActiveMarketOrders, setOnlyActiveMarketOrders] = useState(false);
  const filteredOpenOrderRows =
    onlyActiveMarketOrders && activeMarket !== undefined
      ? visibleOrders.filter((row) => row.type === "perps" && row.market.coin === activeMarket.coin)
      : visibleOrders;
  const openOrdersOnlyActiveMarketCheck =
    visibleOrders.length > 0 && activeMarket !== undefined ? (
      <CheckRow
        testID="orders-only-active-market"
        on={onlyActiveMarketOrders}
        label={i18n._(msg`Hide other markets`)}
        onToggle={() => setOnlyActiveMarketOrders((prev) => !prev)}
      />
    ) : null;
  // 与 `openOrders` 同形状的只读投影，`visibleRows` 换成叠加本地过滤后的结果——「本地勾选把行筛空」
  // 这一态在面板这层单独分支处理（见下方 render），不进这份投影的 `isFilteredEmpty`。
  // `onClearFilters` 顺带把本地勾选也归零，否则点「Clear filters」清不掉这一层。
  const openOrdersForDisplay =
    filteredOpenOrderRows !== openOrders.projection.visibleRows
      ? {
          ...openOrders,
          projection: { ...openOrders.projection, visibleRows: filteredOpenOrderRows },
          onClearFilters: () => {
            openOrders.onClearFilters();
            setOnlyActiveMarketOrders(false);
          },
        }
      : openOrders;

  // 两面各自撑住最小高度（约两张卡）：空态只有一行文案时 tab 条下面会直接塌到底，且两面行数不同会让横滑高度跳。
  // 量高的是 SwipeTabs 里包内容的那层（页壳会被 pager 拉高），故 min-h 必须挂在 render 交出的内容上。
  // px-gutter 落这层而非外层 wrapper：pager 的裁剪窗/手势区要到屏幕真边缘，内容自己补一份视觉内边距。
  // Account 宿主不在 pager 里：内容自然高度即可，空态不需要撑高。
  const face = (children: ReactNode) => (
    <View className={isTradeEmbed ? "min-h-[240px] px-gutter" : "px-gutter"}>{children}</View>
  );
  const historyRail = isTradeEmbed ? (
    <PanelRail>
      <PanelHistoryLink testID="positions-history" />
    </PanelRail>
  ) : undefined;

  // 未登录态两面同文案：横滑时两页都是它，不出现「滑过去才发现没登录」。
  const signedOutNotice = (
    <View className="flex-1 justify-center">
      <Text className="font-normal py-6 text-center text-body text-text-3">
        <Trans>Sign in to view positions and open orders</Trans>
      </Text>
    </View>
  );

  const tabs: SwipeTabSpec<Tab>[] = [
    {
      value: "positions",
      label: i18n._(msg({ message: `Positions (${ph({ count: positions.length })})` })),
      right: historyRail,
      render: () =>
        face(
          address === undefined ? (
            signedOutNotice
          ) : allPositions.length === 0 ? (
            isTradeEmbed ? (
              <View className="flex-1 justify-center">
                <Text className="font-normal py-6 text-center text-body text-text-3">
                  <Trans>No open positions</Trans>
                </Text>
              </View>
            ) : (
              <EmptyState icon="reader-outline" text={t`No open positions`} />
            )
          ) : positions.length === 0 ? (
            // 过滤把本市场筛空了：入口留着，否则用户无从解释「我其它仓位去哪了」。
            <View className="flex-1">
              <View className="flex-row items-center justify-between">{onlyActiveMarketCheck}</View>
              <View className="flex-1 justify-center">
                <Text className="font-normal py-6 text-center text-body text-text-3">
                  <Trans>No positions in this market</Trans>
                </Text>
              </View>
            </View>
          ) : (
            <View>
              <View className="mb-1 flex-row items-center justify-between">
                {onlyActiveMarketCheck}
                <PanelBulkActionButton
                  label={t`Close All`}
                  onPress={() => {
                    // 范围 = 点击时可见的行（过滤开着时只平当前市场），与挂单侧 Cancel all 同口径。
                    openGatedActionSheet({
                      kind: "closeAll",
                      coins: new Set(positions.map((p) => p.position.coin)),
                    });
                  }}
                />
              </View>
              {positions.map(({ position: p, market, account }, i) => (
                <PositionCard
                  key={p.coin}
                  position={p}
                  market={market}
                  account={account}
                  orders={tpslOrders ?? []}
                  hideBalances={hideBalances}
                  dexFreshness={freshnessOfDex(market.perpDex)}
                  last={i === positions.length - 1}
                  onTpSl={() => openGatedActionSheet({ kind: "tpsl", coin: p.coin })}
                  onClose={() => openGatedActionSheet({ kind: "close", coin: p.coin })}
                  onAdjustMargin={(markPx) =>
                    openGatedActionSheet({ kind: "margin", coin: p.coin, markPx })
                  }
                  // 切市场：入口交出本行 canonical coin，转给宿主给的去向（Trade 缺省 = 唯一写入口，Account = 选市场 + 跳交易页）。
                  onSelectMarket={onSelectMarket}
                  // 改杠杆：先过统一写入口门，放行才呈现 sheet；目标 coin 逐行显式传入，不经 active market。
                  // 权威帧在弹出前取好：持仓币的订阅由根部 `TradeCapacityLease` 前台常驻，这里同步
                  // 就绪；只有冷启首帧未到那一瞬才会等，最多一档超时再弹。
                  onAdjustLeverage={() => {
                    void entryAction.run().then(async (outcome) => {
                      if (!outcome.ran) return;
                      await prefetchTradeCapacity(address, p.coin);
                      openActionSheet({ kind: "leverage", coin: p.coin });
                    });
                  }}
                  // 分享：读路径，不过写入口门；快照由卡片在点击瞬间冻结后交出，这里只负责呈现 sheet。
                  onShare={(snapshot) => openActionSheet({ kind: "share", snapshot })}
                  onReverse={(mid) => {
                    void entryAction.run().then((outcome) => {
                      if (!outcome.ran) return;
                      if (skipReverseConfirm) {
                        void reverseDirect(reversingRef, submit, p, market, mid);
                      } else {
                        openActionSheet({ kind: "reverse", coin: p.coin });
                      }
                    });
                  }}
                />
              ))}
            </View>
          ),
        ),
    },
    {
      value: "orders",
      label: i18n._(
        msg({
          message: `Open Orders (${ph({ count: filteredOpenOrderRows.length })})`,
        }),
      ),
      right: historyRail,
      // 运行中的 TWAP 母单排在挂单前：它同样是「此刻挂着的委托」，只是生命周期归 HL twapStates
      // 而非 openOrders。
      render: () =>
        face(
          address === undefined ? (
            signedOutNotice
          ) : onlyActiveMarketOrders &&
            activeMarket !== undefined &&
            visibleOrders.length > 0 &&
            filteredOpenOrderRows.length === 0 ? (
            // 勾选把本市场挂单筛空了：入口留着（与 Positions 对称）。不走 OpenOrdersSection
            // 的 `isFilteredEmpty` 空态——那套 flex-1 空态是给 SwipeTabs pager 外的场景写的，
            // pager 页内 flex:1 对子树不生效（react-native-pager-view 已知限制），故这里另起
            // 一段不吃 flex 的提示，不复用那套机制。
            <View>
              <View className="flex-row items-center justify-between">
                {openOrdersOnlyActiveMarketCheck}
              </View>
              <Text className="font-normal py-10 text-center text-body text-text-3">
                <Trans>No open orders in this market</Trans>
              </Text>
            </View>
          ) : (
            <OpenOrdersSection
              address={address}
              read={openOrdersForDisplay}
              feedback={cancelFeedback}
              leadingSlot={openOrdersOnlyActiveMarketCheck}
              onSelectPerpMarket={onSelectMarket}
              emptyState={
                isTradeEmbed ? undefined : (
                  <EmptyState icon="receipt-outline" text={t`No open orders`} />
                )
              }
              bulkAction={
                // Cancel all 只作用于**当前可见的** resting 挂单——被筛掉的单不在撤单范围内
                // （TWAP 母单走各自 Terminate，与 web 同口径）。
                filteredOpenOrderRows.length > 0 ? (
                  <PanelBulkActionButton
                    label={t`Cancel all`}
                    testID="orders-cancel-all"
                    onPress={() => {
                      openGatedActionSheet({
                        kind: "cancelAllOrders",
                        onlyCoin: onlyActiveMarketOrders ? activeMarket?.coin : undefined,
                        onlyPerps: !isTradeEmbed,
                      });
                    }}
                  />
                ) : undefined
              }
            />
          ),
        ),
    },
    {
      value: "strategy",
      label: i18n._(msg({ message: `Strategy (${ph({ count: strategyCount })})` })),
      right: historyRail,
      render: () =>
        face(
          address === undefined ? (
            signedOutNotice
          ) : (
            <StrategySection
              address={address}
              twapRows={twapActiveRows}
              chases={activeChases}
              liveDeployments={liveDeployments}
              terminateActionFor={terminateActionFor}
              feedback={cancelFeedback}
            />
          ),
        ),
    },
  ];
  // Account 宿主只要 Positions / Open Orders 两面（设计稿 `MPerpsTab`）；TWAP / Chase 策略留在 Trade 屏。
  const visibleTabs = isTradeEmbed ? tabs : tabs.filter((spec) => spec.value !== "strategy");

  if (!isTradeEmbed) {
    const current = visibleTabs.find((spec) => spec.value === tab) ?? visibleTabs[0];
    return (
      <View className="pt-5">
        <View className="mb-1 px-gutter">
          <LineTabs
            size="kit"
            options={visibleTabs.map((spec) => ({ value: spec.value, label: spec.label }))}
            value={current?.value ?? "positions"}
            onChange={setTab}
            testID="panel-tab"
          />
        </View>
        {current?.render()}
        <PositionActionSheet sheet={actionSheet} />
      </View>
    );
  }

  return (
    <View className="pt-3.5">
      <SwipeTabs
        value={tab}
        onChange={setTab}
        testID="panel-tab"
        tabsClassName="px-gutter mb-3.5"
        tabs={visibleTabs}
      />
      <PositionActionSheet sheet={actionSheet} />
    </View>
  );
}
