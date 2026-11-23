/**
 * MyPredictionsPage — `/{locale}/prediction/mine`：**Polymarket 只读持仓查看器**（Phase-2c）。
 *
 * Positions / History 走 Data API 全公开免鉴权、只认一个地址 ⇒ 这两面**零鉴权、零写、零签名**
 * （ADR-0065 Addendum 6）。**但 Orders tab 例外**——见下。
 *
 * ⚠️ **诚实定性（读之前必须知道）**：持仓面对**没下过单**的用户仍恒空（下单 Phase-2b 已通、但需先
 * Enable Trading + 挂单）。⇒ **空态仍是持仓面的主界面**，必须诚实说清「为什么空」（见 `PredictionAccountState`）。
 *
 * ✅ **已点亮**（原「刻意的缺席」表的一部分，别再照旧表当漏做）：
 * - **`Cash` 卡**（票 02）——链上读 pUSD（砍它的理由「balanceOf = 0」是拿 USDC 量 pUSD 账户所致，已证伪）；
 * - **`Deposit` 按钮**（票 04）——Polymarket 自己的桥通了（当年不做是因为「壳里现成的是 HL 的桥」）；
 * - **身份 seam**（票 03）——现在查的是官方规则选出的 active 账户，不再是 master EOA；
 * - **`Orders` tab**（ADR-0071）——列私有挂单 + 撤单/全撤。🔴 **它打破本页零签名性质**：挂单**无公开
 *   endpoint**，光列表就要 L2 creds ⇒ 一次显式解锁签名（走**连接的钱包**、不吃 DEV 覆盖，见 `useMyOpenOrders`）。
 *
 * 仍然刻意缺席（**别当漏做**，完整表见 CONTEXT.md §Phase-2c）：`Portfolio`/`Today's PnL` 卡 ·
 * `Deposit & Withdrawal` tab · `Withdraw` 按钮 · `Sell`/`Close`/`Redeem`/`Share`/`Settings` 动作 ·
 * handle「forsigner」· mobile 壳。
 * **判据**：一个当前无论如何填不满的槽，渲出来就是对用户的承诺违约；渲 `—` 比不渲更坏。
 */
import { useState, type ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { useParams } from "@tanstack/react-router";

import { useMasterAddress } from "@sigla/account";
import { usePredictionAccount, usePredictionPositions, usePusdBalance } from "@sigla/prediction";
import { setHideBalances, useHideBalances } from "@sigla/trade-settings";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { useHyperliquidAuth, useOpenLoginDialog } from "@/platform/auth";

import { PredictionNav } from "../PredictionNav";
import { HistoryTab } from "./HistoryTab";
import { OrdersTab } from "./OrdersTab";
import { OtherAccountsNotice } from "./OtherAccountsNotice";
import { filterPositions, type PositionFilter } from "./positionFilter";
import { PositionsTab } from "./PositionsTab";
import { PredictionAccountState, type EmptyKind } from "./PredictionAccountState";
import { ProfileHeader } from "./ProfileHeader";
import { isSignedOutForAccountData, sessionDisplay } from "./sessionDisplay";
import { SummaryCards } from "./SummaryCards";
import { useMyOpenOrders } from "./useMyOpenOrders";
import { usePredictionIdentity } from "./usePredictionIdentity";

export function MyPredictionsPage(): ReactElement {
  const { locale } = useParams({ from: "/$locale" });
  const auth = useHyperliquidAuth();
  const openLoginDialog = useOpenLoginDialog();
  const masterAddress = useMasterAddress();
  const { account, isDebugOverride, isResolving } = usePredictionIdentity();
  const hideBalances = useHideBalances();
  const [filter, setFilter] = useState<PositionFilter>("All");

  const { positions, summary, isLoading, isError, error, refetch } =
    usePredictionPositions(account);
  // Orders tab：**认证路径**（连接的钱包，不吃 DEV 覆盖）——与 Positions/History 的公开读路径正交。
  const openOrders = useMyOpenOrders();
  // Cash = 账户 pUSD 余额（链上读，免鉴权）。**与持仓查同一个地址** —— 两条路径读同一个账户，
  // 免得再出「调试路径与真实路径在测两种不同地址」那种事（findings §3.3 的原 bug 形状）。
  const { data: cash } = usePusdBalance({ address: account });
  // 「你在别处还有钱」：Cash 卡上那个数**只含 active 账户**——多账户用户看到 1.91 而实际有 11.91
  // 时会认为 Sigla 弄丢了他的钱（findings §3.2 是真实钱包）。同 key 命中缓存，不多打一发请求。
  const { data: accountSet } = usePredictionAccount({ owner: masterAddress });
  // 筛选跑在**全集**上（非分页子集）——官方无按盈亏筛的服务端参数，故必须握全集（ticket 04）。
  const visiblePositions = filterPositions(positions, filter);

  const session = sessionDisplay(auth.state.kind);
  // DEV 覆盖生效时，会话态**不该遮蔽数据**——覆盖的意义就是脱离身份验数据链。
  // 判据收在 `sessionDisplay` 里：顶栏账户下拉是第二个消费面，两份拷贝会漂。
  const isSignedOut = isSignedOutForAccountData(auth.state.kind, { isDebugOverride });
  // 账户解析在途 ⇒ 与会话解析同等对待（骨架，不闪空态）：地址还没算出来时说「你没有持仓」是撒谎。
  const isSessionResolving = (session.isSessionResolving || isResolving) && !isDebugOverride;

  // 空态成因：查的是 DEV 指定的地址，还是用户自己的活跃账户（后者要多补两句诚实告诫）。
  // ✅ 票 03 已接通 seam ⇒ 真实路径查的是官方规则选出的正确账户，不再有「可能没接对地址」这一支。
  const emptyKind: EmptyKind = isDebugOverride ? "no-data" : "own-account";

  return (
    <main className="bg-background min-h-[calc(100vh-var(--app-header-h,0px))] overflow-auto">
      <div className="mx-auto flex max-w-[1300px] flex-col gap-4 px-[22px] py-5 pb-[60px]">
        {/* 三面共享的固定顶部 chrome（ADR-0065 A-15）。`"none"` = 不高亮任何分类：本页不属于任何分类。
            原来的面包屑（Prediction › My Predictions）随之删掉——分类条已经提供了回列表的路径，
            两者是同一区域里的第二套导航。层级感由下面的 h2 承接。 */}
        <PredictionNav activeCategory="none" />

        <h2 className="text-foreground text-display-sm m-0 leading-8 font-extrabold tracking-[-0.03em]">
          <Trans>My Predictions</Trans>
        </h2>

        {/* 地址已知才渲 profile 头——**不渲 `—` 占位**（那承诺「将来会有」而我们说不清何时）。 */}
        {account && <ProfileHeader account={account} isDebugOverride={isDebugOverride} />}

        {/* 统计卡：三个数与逐行 Σ 同源同时刻（同一份 /positions 响应，不调 /value）。
            卡是**账户口径**、表是视图口径 ⇒ 卡**不随筛选变**（喂全集 summary，非 visiblePositions）。 */}
        <SummaryCards
          summary={summary}
          cash={cash ?? null}
          hideBalances={hideBalances}
          onToggleHideBalances={() => setHideBalances(!hideBalances)}
        />

        {/* 紧贴 Cash 卡下方——它要澄清的就是那个数（干净的新用户不触发）。 */}
        <OtherAccountsNotice accounts={accountSet?.otherFunded ?? []} />

        <Tabs defaultValue="positions" className="flex flex-col gap-3">
          {/* 3 个 tab（稿子的 Deposit & Withdrawal 仍砍，见文件头）：Orders 已点亮（认证路径）。 */}
          <TabsList variant="trade" className="border-border h-10 justify-start border-b px-0">
            <TabsTrigger
              value="positions"
              className="text-muted-foreground data-[state=active]:!border-primary data-[state=active]:!text-foreground gap-1.5"
            >
              <Trans>Positions</Trans>
              {positions.length > 0 && (
                <span className="bg-fill-2 text-muted-foreground rounded-control text-caption min-w-4 px-1.5 py-px text-center font-mono leading-4 font-semibold">
                  {positions.length}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger
              value="orders"
              className="text-muted-foreground data-[state=active]:!border-primary data-[state=active]:!text-foreground gap-1.5"
            >
              <Trans>Orders</Trans>
              {/* 计数只在**解锁后**才知道（未解锁不发认证请求）⇒ 未解锁不渲徽标（不假装 0）。 */}
              {openOrders.unlocked && openOrders.orders.length > 0 && (
                <span className="bg-primary/15 text-primary rounded-control text-caption min-w-4 px-1.5 py-px text-center font-mono leading-4 font-semibold">
                  {openOrders.orders.length}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger
              value="history"
              className="text-muted-foreground data-[state=active]:!border-primary data-[state=active]:!text-foreground"
            >
              <Trans>History</Trans>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="positions" className="m-0 p-0">
            <PredictionAccountState
              isSignedOut={isSignedOut}
              isSessionResolving={isSessionResolving}
              isLoading={isLoading}
              isError={isError}
              error={error}
              // 空判据用**全集**：筛没了是表内的事（PositionsTab 自己说），不是账户空。
              isEmpty={positions.length === 0}
              emptyKind={emptyKind}
              emptyTitle={<Trans>No positions</Trans>}
              emptyDescription={
                emptyKind === "own-account" ? (
                  <Trans>Your Polymarket account holds no positions.</Trans>
                ) : (
                  <Trans>This address holds no Polymarket positions.</Trans>
                )
              }
              onRetry={refetch}
            >
              <PositionsTab
                positions={visiblePositions}
                filter={filter}
                onFilterChange={setFilter}
                locale={locale}
                hideBalances={hideBalances}
              />
            </PredictionAccountState>
          </TabsContent>

          <TabsContent value="orders" className="m-0 p-0">
            <OrdersTab
              view={openOrders}
              isSignedOut={isSignedOut}
              isSessionResolving={isSessionResolving}
              isDebugOverride={isDebugOverride}
              onConnect={() => openLoginDialog()}
              locale={locale}
            />
          </TabsContent>

          <TabsContent value="history" className="m-0 p-0">
            <HistoryTab
              account={account}
              isSignedOut={isSignedOut}
              isSessionResolving={isSessionResolving}
              emptyKind={emptyKind}
              hideBalances={hideBalances}
              locale={locale}
            />
          </TabsContent>
        </Tabs>
      </div>
    </main>
  );
}
