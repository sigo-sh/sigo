/**
 * PredictionAccountMenu — 顶部 chrome 右上角那颗 `My Predictions` 账户下拉（ADR-0065 Addendum 19）。
 *
 * = 触发按钮（文案不变 + `▾`）+ 面板：上层只读余额（`Portfolio` / `Cash`），下层两个去处
 * （`My Predictions` / `Settings`）。**只读、只导航**——不做充值 / 提现 / 下单 / 登出。
 *
 * 🔴 **取数只在打开时发生，且这是结构性的**：本控件跟着 `PredictionNav` 走遍 browse / detail / mine
 * 全部面，而余额要三段链式请求（解析 active 账户 → Data API 持仓 → 链上 pUSD）。常驻取数 = 每张详情页
 * 都背一条它用不到的请求链，违 A-15.3 那条「chrome 里的取数搭便车、不自己轮询」。
 * 实现上**不是**给三个 hook 传 `enabled`，而是把它们全关进 `<AccountBalancesContainer/>`——
 * Radix 的 `DropdownMenuContent` 关闭时整个不挂载 ⇒ hook 根本不存在，**忘不掉也绕不过**。
 * 关闭即卸载还顺带停掉 `usePredictionPositions` 那 15s 轮询。
 *
 * 🔴 **按钮文案与高度一个字不动**（`My Predictions`，`h-[38px]`）——顶部 chrome 的高度契约由
 * A-15 的 e2e 闸盯着，三面 y 必须相等。宽度确实因 `▾` 变宽了，但那条闸量的是 y，且这一行是
 * 右对齐的 flex ⇒ 不影响任何面的纵向布局。`▾` 用 CSS 旋转跟随 `data-state`，不引入第二个状态源。
 *
 * 稿：`https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/pc/prediction-pc.jsx` 的 `PredNav`（586–711）。
 * **稿里的 `My Favorites` / `User Guide` 刻意不渲**：本仓无 prediction 收藏功能、无 User Guide 站
 * ——填不满的槽渲出来就是对用户的承诺违约（同 `MyPredictionsPage` 头注那条判据）。
 */
import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronDown, Settings, TrendingUp } from "lucide-react";

import { usePredictionPositions, usePusdBalance } from "@sigla/prediction";
import { projectPredictionPortfolio } from "@sigla/prediction/shell";
import { useHideBalances } from "@sigla/trade-settings";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";

import { useHyperliquidAuth } from "@/platform/auth";

import { isSignedOutForAccountData, sessionDisplay } from "./mine/sessionDisplay";
import { usePredictionIdentity } from "./mine/usePredictionIdentity";
import { PredictionAccountBalances } from "./PredictionAccountBalances";

/**
 * 余额那块的取数容器——**只在面板打开时挂载**（见文件头）。
 *
 * ⚠️ 本文件是**区块根件**，引 `mine/` 下的身份 hook 与格式化助手是规则明文放行的
 * （`package-by-feature/no-sibling-face-import`：直接住区块根的文件没有「面」，引任何后代都合法）。
 * 刻意不另起一套身份解析：mine 面与本面板查的必须是**同一个账户**，两套迟早漂成两个地址。
 * 同 queryKey 还带来一个副产品——在 mine 页上打开这个面板**零额外请求**，且面板里的 Cash 与页面上
 * 那张 Cash 卡永远同数。
 */
function AccountBalancesContainer(): ReactElement | null {
  const auth = useHyperliquidAuth();
  const { account, isDebugOverride, isResolving } = usePredictionIdentity();
  const hideBalances = useHideBalances();

  const { summary, isLoading, isError } = usePredictionPositions(account);
  const { data: cash, isLoading: isCashLoading } = usePusdBalance({ address: account });

  const session = sessionDisplay(auth.state.kind);
  // 判据收在 `sessionDisplay` 里（含 DEV 覆盖豁免 + 它的单测）——mine 整页与本面板共用同一条规则。
  const isSignedOut = isSignedOutForAccountData(auth.state.kind, { isDebugOverride });
  // 会话态未定 / 账户还没算出来 / 两条查询在途，对用户都是同一件事：**在查**。
  const isPending =
    (session.isSessionResolving || isResolving || isLoading || isCashLoading) && !isSignedOut;

  /*
   * 🔴 **取数失败必须显式转成 `null`**：`usePredictionPositions` 失败时返的是 `query.data ?? []`
   * ⇒ `positionValue` 是货真价实的 `BigNumber(0)`、`isLoading` 也已是 false。不接 `isError` 的话，
   * 持仓挂了会让合计静默等于现金——一个偏小但看起来完全正常的数（code-review 抓出来的）。
   * 现金那一侧不必同样处理：`usePusdBalance` 失败时 `data` 本就是 `undefined` ⇒ 已经落进 `null`。
   */
  const positionValue = isError ? null : summary.positionValue;

  return (
    <PredictionAccountBalances
      // 合计的口径在域层（缺任一加数返 null，别在这里补回落）。
      portfolio={projectPredictionPortfolio({ positionValue, cash: cash ?? null })}
      cash={cash ?? null}
      isSignedOut={isSignedOut}
      isPending={isPending}
      hideBalances={hideBalances}
    />
  );
}

export function PredictionAccountMenu(): ReactElement {
  const { locale } = useParams({ from: "/$locale" });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="secondary"
          size="large"
          className="group shrink-0"
          data-testid="prediction-account-menu"
        >
          <Trans>My Predictions</Trans>
          <ChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-[258px]">
        <AccountBalancesContainer />
        <DropdownMenuGroup>
          <DropdownMenuItem asChild>
            <Link to="/$locale/prediction/mine" params={{ locale }}>
              <TrendingUp />
              <Trans>My Predictions</Trans>
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to="/$locale/settings" params={{ locale }}>
              <Settings />
              <Trans>Settings</Trans>
            </Link>
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
