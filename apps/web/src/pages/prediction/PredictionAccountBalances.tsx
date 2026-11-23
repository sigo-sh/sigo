/**
 * PredictionAccountBalances — 账户下拉顶部那块只读余额（`Portfolio` / `Cash`）。
 *
 * **纯展示、零 hook**：取数与身份判定全在 `PredictionAccountMenu`（容器）。拆开是为了让下面这三条
 * 各自能独立造成事故的判据被组件测钉死，而不必起浏览器（ADR-0051「能低层抓的 bug 不上高层」）：
 *
 * 1. 🔴 **确信未登录 → 整块一个字都不渲**。这里刻意**不**退化成两个 `—`：`—` 在本仓的既有语义是
 *    「读不到」（见 `SummaryCards` 的 Cash 卡），把它用在「你还没登录」上是另一件事，而这块面板
 *    没有任何别的地方能说清区别。
 * 2. 🔴 **在途渲骨架，不渲 `—`**。「在查」与「查不到」是两回事（同 `PredictionAccountState` 的
 *    三态分辨纪律）；且会话态未定时**绝不**先渲空再弹出内容——那是面板高度的二段跳。
 * 3. 🔴 **合计缺加数 → `—`**，判据在域层（`projectPredictionPortfolio` 返 `null`），本组件只照着渲。
 */
import type { ReactElement, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { formatCashUsd, formatUsd, maskable } from "./mine/myPredictionsViewModel";

export interface PredictionAccountBalancesProps {
  /** Prediction Portfolio = 持仓市值 + 现金；`null` = 缺加数 ⇒ 渲 `—`（域层判据）。 */
  readonly portfolio: BigNumber | null;
  /** 账户 pUSD 余额；`null` = 还没读到 ⇒ 渲 `—`。 */
  readonly cash: BigNumber | null;
  /** **确信**未登录（`SessionState.kind === "SignedOut"`）⇒ 整块不渲。 */
  readonly isSignedOut: boolean;
  /** 身份解析 / 取数在途 ⇒ 两行都渲骨架。 */
  readonly isPending: boolean;
  /** 隐私眼睛（跨页共享的用户级偏好，切换点在 mine 的统计卡上，本面板只跟随）。 */
  readonly hideBalances: boolean;
}

function BalanceRow({ label, children }: { label: ReactNode; children: ReactNode }): ReactElement {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted-foreground text-body font-semibold">{label}</span>
      {children}
    </div>
  );
}

export function PredictionAccountBalances({
  portfolio,
  cash,
  isSignedOut,
  isPending,
  hideBalances,
}: PredictionAccountBalancesProps): ReactElement | null {
  // 判据 1：没账户就没有余额——不是「余额读不到」。
  if (isSignedOut) return null;

  const money = maskable(hideBalances);
  // 两行两个门：Portfolio 是镜像权威值，Cash 是可花的钱（容量上限，不得多显）——ADR-0132 决策 1。
  const amount = (value: BigNumber | null, format: (value: BigNumber) => string): ReactNode =>
    isPending ? (
      <Skeleton className="h-4 w-20" />
    ) : (
      <span className="text-foreground text-body-lg font-mono font-bold">
        {value === null ? "—" : money(format(value))}
      </span>
    );

  return (
    <div
      className="bg-card rounded-container mb-1 flex flex-col gap-2.5 px-4 py-3.5"
      data-testid="prediction-account-balances"
    >
      <BalanceRow label={<Trans>Portfolio</Trans>}>{amount(portfolio, formatUsd)}</BalanceRow>
      <BalanceRow label={<Trans>Cash</Trans>}>{amount(cash, formatCashUsd)}</BalanceRow>
    </div>
  );
}
