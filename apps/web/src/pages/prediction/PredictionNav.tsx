import type { ReactElement } from "react";
import { Plural, Trans } from "@lingui/react/macro";
import { ArrowDownToLine } from "lucide-react";

import { useTrendingEvents } from "@sigla/prediction";
import { formatVolume, projectTrendingView, type CategoryNavKey } from "@sigla/prediction/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";

import { CategoryNav } from "./CategoryNav";
import { PredictionAccountMenu } from "./PredictionAccountMenu";
import { PredictionDepositDialog } from "./PredictionDepositDialog";
import { PredictionSearchBox } from "./PredictionSearchBox";

/**
 * PredictionNav — prediction 全部路由面共享的顶部 chrome（ADR-0065 A-15）。
 *
 * = 固定标题块（h1 + 规模统计副标 + 搜索 + Deposit + My Predictions）+ 下方的 `CategoryNav`。
 * 三个面（browse / detail / mine）**挂的是同一个组件、同一份文案**。
 *
 * 🔴 **标题恒为「Prediction Markets」，刻意不随分类 / 搜索 / market 变**——这不是偷懒，是本组件存在的
 * 理由本身：A-14 只把分类条搬去详情页，结果它在列表页落 `top:151`、详情页落 `top:74`，点一下跳 77px。
 * 而只要标题块的内容会变（分类名长短、market 标题折行、窄屏搜索框换行），「不跳」就只能靠内容恰好等高
 * ——那不是保证，是巧合。**固定文案 = 固定高度 = 结构上不可能跳**。
 * 分类头文案与搜索结果计数因此移到网格正上方那一行（`PredictionPage` 内联），它们本来描述的就是网格。
 *
 * 🔴 副标的统计**搭便车、不自己轮询**（`poll: false`）：本组件跟着用户走遍每个面，若也按 60s 轮询，
 * 详情页 / mine 页会常驻一条它们用不到的请求。同 queryKey 多 observer 取最短 interval ⇒ 列表页的
 * 新鲜度仍由网格那个 observer 保证。数据没到就**渲空行**（不渲 `$0 traded` 那种编造的数字），
 * 高度由 `min-h` 兜住——诚实与不跳在这里不冲突。
 */
export function PredictionNav({
  activeCategory,
}: {
  /** 透传给 `CategoryNav`：列表页传 `category ?? TRENDING_CATEGORY_KEY`，详情 / mine 传 `"none"`。 */
  readonly activeCategory: CategoryNavKey | "none";
}): ReactElement {
  const { data: layers } = useTrendingEvents({ poll: false, demand: ACTIVE_MARKET_DATA_DEMAND });
  const { summary, headline } = projectTrendingView(layers ?? { featured: [], events: [] });
  // 有真数据才出统计——口径同 `PredictionPage`：加载 / 失败态下 summary 恒为零，渲出来就是
  // 「$0 traded · 0 markets」这种编造的数字。
  const hasMarkets = headline !== null;

  return (
    /*
     * 🔴 **自带内部间距、不吃宿主容器的 `gap`**（用 `div` 不用 fragment）：起初这里是 fragment，
     * 于是标题块与分类条之间的距离由各页容器决定——列表页 `gap-[18px]`、详情/mine `gap-4`
     * ⇒ 分类条落 151 vs 149，**还是差 2px**（实测量出来的，不是推的）。一个「三面共享的固定 chrome」
     * 的高度不该由宿主决定，否则「不跳」这条保证在下一个新面上又要重新验一遍。
     */
    <div className="flex flex-col gap-[18px]">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-foreground text-display-sm m-0 leading-8 font-extrabold tracking-[-0.03em]">
            <Trans>Prediction Markets</Trans>
          </h1>
          {/*
           * **高度契约**：统计未到 / 取数失败时这一行渲空而不是消失，否则整块矮一截 = 又跳。
           * 🔴 `leading-[18px]` 与 `min-h-[18px]` **必须成对**：只写 `min-h` 的话，有内容那一版的行高
           * 走 preflight 的 `line-height:1.5` = 18.75px，空版 18px ⇒ 数据落地的瞬间仍会抖 0.75px
           * （review 抓出来的；`Math.round` 过的 e2e 恰好看不见它）。钉死行高，两版都是 18。
           */}
          {/* `data-testid` 是判据本身：按 `/traded/` 文本找会在 mine 页撞上账户提示里的
              「if you traded…」（e2e strict mode 当场红过）。 */}
          <p
            className="text-muted-foreground text-label mt-1.5 min-h-[18px] leading-[18px] font-medium"
            data-testid="prediction-nav-stats"
          >
            {hasMarkets ? (
              <Trans>
                {formatVolume(summary.totalVolume)} traded · {formatVolume(summary.volume24h)} 24h
                volume · <Plural value={summary.marketCount} one="# market" other="# markets" /> ·
                trades settle in pUSD
              </Trans>
            ) : null}
          </p>
        </div>

        <div className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 sm:flex sm:w-auto">
          {/* 恒渲（不再按面隐藏）：空分类里搜索无用但无害，而搜索框消失是死路（PRD story 8）。 */}
          <PredictionSearchBox />

          {/*
           * Polymarket 充值入口。**与顶栏那个 Deposit 不是一回事**——顶栏的走 `pages/funding`
           * （Hyperliquid 入金）。此前本弹窗只挂在票据的余额不足分支与 mine 的 ProfileHeader 上
           * ⇒ 列表页压根没有 Polymarket 充值入口，本组件顺带补上（ADR-0065 A-15）。
           */}
          <PredictionDepositDialog
            trigger={
              <Button
                type="button"
                size="large"
                variant="secondary"
                className="shrink-0"
                leftIcon={<ArrowDownToLine className="size-4" />}
              >
                <Trans>Deposit</Trans>
              </Button>
            }
          />

          {/*
           * My Predictions 入口（ticket 07）。
           *
           * 🔴 **刻意挂在这里、不挂全局 `AccountPopover`**：那里的入口只在 `SessionState.kind === "Ready"`
           * （= HL agent approve 完成）时渲染 ⇒ 挂进去 = **把一个只读的 Polymarket 面门控在
           * Hyperliquid 交易就绪背后**，直接违 ADR-0013 与 `useMasterAddress` 的 docblock
           * （只读查询不等 `TradingSigner`）。且本面是 Polymarket 专属（决策 4「不并 portfolio」）
           * ——入口不该横跨 perps/spot/vaults 全站。
           *
           * ✅ **已升级成账户下拉**（Addendum 19）：当年写「稿子说 account dropdown 但只有一项 ⇒ 做按钮
           * 不做下拉；有第二项再升级」——第二项到了（余额头 + Settings 去处）。取数只在打开时发生，
           * 见 `PredictionAccountMenu` 头注（A-15.3 那条搭便车纪律的延伸）。
           */}
          <PredictionAccountMenu />
        </div>
      </div>

      {/* `"none"` 原样透传——`CategoryNav` 的第三值语义就是为详情 / mine 这种「不属于任何分类」的面定的（A-14.4）。 */}
      <CategoryNav active={activeCategory} />
    </div>
  );
}
