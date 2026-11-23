// 现货交易页底部区（SIGLA-596）—— 按 perps `PositionsOrdersPanel` 的骨架重排：LineTabs
// `Balances` / `Open Orders (n)` + 右侧 `Cancel all` + `History`。判官是 mobile 设计稿，现货 =
// perps 骨架减去内核不支持的能力块（ADR-0117）：没有 positions，Positions 位由现货语义的余额顶替，
// 也就没有 `Close all`。右侧两类入口是两面共用的呈现件（`TradePanelRail`）。
//
// 挂单区与 perps 面同源：交易页的账户层恒在（单一 HyperCore 账户挂一切），故这一区直接复用
// `useOpenOrdersProjection` + `OpenOrdersSection` + `OrdersCancelAllSheet`——跨 Perps / Spot /
// Outcomes 的行、筛选排序、批量撤单都不另起一套。**surface 传 `spot`**：`Market: Active` 在这一面
// 指当前现货市场，传成 perp 会让「筛当前市场」筛出另一条腿的行；确认框收同一个 surface，
// 保证「看到什么就撤什么」。
//
// Balances 口径复用 `useSpotBalanceList`（与 Portfolio 现货区同源），估值派生归 `@sigla/spot` 的
// `useSpotBalanceRows`，此处只做格式化。
import { useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import { useTradingWriteEntryAction } from "@sigla/account";
import { usePerpMarkets, useTwapStates } from "@sigla/perps";
import type { TwapMarketMaps } from "@sigla/portfolio";
import { indexSpotMarketsByCoin, projectTwapActivityRows } from "@sigla/portfolio/shell";
import type { Address } from "@sigla/shared-kernel";
import {
  useSpotBalanceList,
  useSpotBalanceRows,
  useSpotMarkets,
  useSpotTokenDirectory,
  type SpotBalanceRow,
} from "@sigla/spot";
import type { ActiveLiveDeployment } from "@sigla/strategy";
import { useHideBalances } from "@sigla/trade-settings";

import { currentSpotAssetLogoIdentity } from "../../../platform/asset-branding/identity";
import { maskBalance } from "../../../platform/format/maskPnl";
import { formatTokenAmount } from "../../../platform/format/tokenAmount";
import { formatOfficialUsd } from "../../../platform/format/usd";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { FreshnessFrame } from "../../../platform/realtime/FreshnessMark";
import { Coin, Sheet, SwipeTabs, useSheet } from "../../../ui";
import { OpenOrdersSection } from "../OpenOrdersSection";
import { OrdersCancelAllSheet } from "../OrdersCancelAllSheet";
import { StrategySection } from "../StrategySection";
import { PanelBulkActionButton, PanelHistoryLink, PanelRail } from "../TradePanelRail";
import { useTwapTerminateActions } from "../twapTerminateActions";
import { useActiveChases } from "../useActiveChases";
import { useCancelSheetOnIdentityChange } from "../useCancelSheetOnIdentityChange";
import { useMobileCancelFeedback } from "../useMobileCancelFeedback";
import { useOpenOrdersProjection } from "../useOpenOrdersProjection";

type Tab = "balances" | "orders" | "strategy";

/**
 * 余额行：币 + 可动用额 ｜ 持有量 + USDC 估值。估值缺席时印 `—`，不臆造 $0.00。
 * 三个数都是「我有多少」，随 Hide balances 遮（ADR-0137，同 web Balances 表）；`—` 不遮。
 */
function SpotBalanceCard({
  row,
  weiDecimals,
  tokenId,
  hideBalances,
  last,
}: {
  readonly row: SpotBalanceRow;
  /** token 的最小单位精度（metadata 未到为 null）；余额展示按它向下取整。 */
  readonly weiDecimals: number | null;
  /** 稳定协议身份；缺席时 Coin 退回生成头像，不按 sym 猜 logo。 */
  readonly tokenId: string | null;
  readonly hideBalances: boolean;
  readonly last: boolean;
}) {
  const { t } = useLingui();
  const { balance } = row;

  return (
    <View
      testID={`spot-balance-${balance.coin}`}
      className={`flex-row items-center gap-2.5 py-3.5 ${last ? "" : "border-b border-hair"}`}
    >
      <Coin
        sym={balance.displayName}
        size={32}
        identity={tokenId === null ? undefined : currentSpotAssetLogoIdentity(tokenId)}
      />
      <View className="min-w-0 flex-1">
        <Text className="text-body font-bold text-foreground">{balance.displayName}</Text>
        <Text
          testID={`spot-balance-available-${balance.coin}`}
          className="font-normal mt-0.5 text-label tabular-nums text-text-3"
        >
          {t`Available`}{" "}
          {maskBalance(formatTokenAmount(balance.available, weiDecimals), hideBalances)}
        </Text>
      </View>
      <View className="items-end">
        <Text
          testID={`spot-balance-total-${balance.coin}`}
          className="text-body font-semibold tabular-nums text-foreground"
        >
          {maskBalance(formatTokenAmount(balance.total, weiDecimals), hideBalances)}
        </Text>
        <Text
          testID={`spot-balance-value-${balance.coin}`}
          className="font-normal mt-px text-label tabular-nums text-muted-foreground"
        >
          {row.usdcValue === null
            ? "—"
            : maskBalance(formatOfficialUsd(row.usdcValue), hideBalances)}
        </Text>
      </View>
    </View>
  );
}

const NO_LIVE_DEPLOYMENTS: ReadonlyArray<ActiveLiveDeployment> = [];

export function SpotBalancesOrdersPanel({
  address,
  liveDeployments = NO_LIVE_DEPLOYMENTS,
}: {
  readonly address: Address | undefined;
  /** 名下活跃的实盘策略部署（SIGLA-2055）：Strategy 面是账户级，在算法单后列出、计数含它们。 */
  readonly liveDeployments?: ReadonlyArray<ActiveLiveDeployment>;
}) {
  const { i18n, t } = useLingui();
  const [tab, setTab] = useState<Tab>("balances");
  // 挂单区自带读装配（偏好驱动的筛选排序 + 跨 context 行）：徽标计数、Cancel all 入口与列表共用
  // 它返回的同一份可见投影，与 perps 面同源。
  const openOrders = useOpenOrdersProjection(address, "spot");
  const demand = useScreenDemand();
  const { data: twaps } = useTwapStates(address, demand);
  const { markets } = usePerpMarkets();
  // twapStates 是用户级全品类（perps + spot 母单同流）：本面 Strategy tab 要把 spot 母单也展示对，
  // 市场 join 必须带 spot 市场表，不能只拿 perp map（SIGLA-1222 的 bug 来源）。
  const { markets: spotMarkets } = useSpotMarkets(demand);
  const entryAction = useTradingWriteEntryAction();
  // 批量撤单 sheet 归本面（ADR-0233）；地址一变即收起，旧账户的撤单确认不得在新账户上下文里提交。
  const cancelAllSheet = useSheet();
  useCancelSheetOnIdentityChange(cancelAllSheet, address ?? "");
  const cancelFeedback = useMobileCancelFeedback();
  const terminateActionFor = useTwapTerminateActions();
  // 行与新鲜度读同一条余额 feed（不多开订阅）：新鲜度只给 FreshnessFrame 横幅用。
  const { freshness: balancesFreshness } = useSpotBalanceList(address, demand);
  const hideBalances = useHideBalances();
  const tokens = useSpotTokenDirectory(demand);
  const balanceRows = useSpotBalanceRows(address, demand);

  const visibleOrders = openOrders.projection.visibleRows;
  const activeTwaps = twaps ?? [];
  // Strategy 面的市场投影：复用与 History/Vault 同一条 `projectTwapActivityRows`（本面只要 active，
  // history/fills 传空数组零成本），壳不再自己按 coin 分类/查表（SIGLA-1222）。
  const twapMarketMaps: TwapMarketMaps = {
    perpByCoin: new Map(markets.map((market) => [market.coin, market])),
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
  // 未登录态两面同文案：横滑时两页都是它，不出现「滑过去才发现没登录」。
  const signedOutNotice = (
    <Text className="font-normal py-6 text-center text-body text-text-3">
      <Trans>Sign in to view balances and open orders</Trans>
    </Text>
  );
  // px-gutter 落这层而非外层 wrapper：pager 的裁剪窗/手势区要到屏幕真边缘，内容自己补一份视觉内边距。
  // min-h 与 perps 面同口径：Strategy 空态是 flex-1 居中，自撑高的父层里会被量成 0 高 ⇒ 裁剪窗
  // 退回 1pt 兜底，文案看不见、页面也接不到横滑手势。
  const pane = (children: ReactNode) => <View className="min-h-[240px] px-gutter">{children}</View>;

  return (
    <View className="pt-3.5">
      <SwipeTabs
        value={tab}
        onChange={setTab}
        testID="spot-panel-tab"
        tabsClassName="px-gutter mb-3.5"
        tabs={[
          {
            value: "balances",
            label: i18n._(msg`Balances`),
            right: (
              <PanelRail>
                <PanelHistoryLink testID="spot-panel-history" />
              </PanelRail>
            ),
            render: () =>
              pane(
                address === undefined ? (
                  signedOutNotice
                ) : balanceRows.length === 0 ? (
                  <Text
                    testID="spot-balances-empty"
                    className="font-normal py-6 text-center text-body text-text-3"
                  >
                    <Trans>No spot balances</Trans>
                  </Text>
                ) : (
                  <FreshnessFrame
                    freshness={balancesFreshness}
                    notice={{
                      stale: t`Balances are delayed.`,
                      lost: t`Live balance updates lost. Showing the last known values.`,
                    }}
                  >
                    {balanceRows.map((row, index) => (
                      <SpotBalanceCard
                        key={row.balance.token}
                        row={row}
                        weiDecimals={tokens.weiDecimalsFor(row.balance.token) ?? null}
                        tokenId={tokens.tokenFor(row.balance.token)?.tokenId ?? null}
                        hideBalances={hideBalances}
                        last={index === balanceRows.length - 1}
                      />
                    ))}
                  </FreshnessFrame>
                ),
              ),
          },
          {
            value: "orders",
            label: i18n._(
              msg({
                message: `Open Orders (${ph({ count: visibleOrders.length })})`,
              }),
            ),
            right: (
              <PanelRail>
                <PanelHistoryLink testID="spot-panel-history" />
              </PanelRail>
            ),
            render: () =>
              pane(
                address === undefined ? (
                  signedOutNotice
                ) : (
                  <OpenOrdersSection
                    address={address}
                    read={openOrders}
                    feedback={cancelFeedback}
                    bulkAction={
                      // Cancel all 只作用于**当前可见的** resting 挂单——被筛掉的单不在撤单范围内
                      // （TWAP 母单走各自 Terminate，与 perps 面 / web 同口径）。
                      visibleOrders.length > 0 ? (
                        <PanelBulkActionButton
                          label={t`Cancel all`}
                          testID="spot-orders-cancel-all"
                          onPress={() => {
                            void entryAction.run().then((outcome) => {
                              if (outcome.ran) void cancelAllSheet.present();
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
            right: (
              <PanelRail>
                <PanelHistoryLink testID="spot-panel-history" />
              </PanelRail>
            ),
            render: () =>
              pane(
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
        ]}
      />
      <Sheet controller={cancelAllSheet} testID="spot-orders-cancel-all-sheet">
        <OrdersCancelAllSheet surface="spot" onClose={cancelAllSheet.confirm} />
      </Sheet>
    </View>
  );
}
