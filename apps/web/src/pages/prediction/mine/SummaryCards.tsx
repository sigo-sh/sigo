/**
 * SummaryCards — 四张统计卡（Cash / Position Value / Unrealized PnL / Realized PnL）+ 隐私眼睛。
 *
 * ✅ **`Cash` 卡已复活**（票 02）：ADR-0065 Addendum 6 I-4 当年砍它的理由是「链上 `balanceOf` 实测
 * whale proxy 也是 0 ⇒ 不存在『查 balanceOf 就是 Cash』的口径」——**该理由已被证伪**：地址没查错，
 * **查错的是币种**。拿 USDC 去量一个以 **pUSD** 计价的账户当然是 0；同一地址的 pUSD 余额是
 * **12,689,119.11**（findings §3.3）。链上读 pUSD 免鉴权、任意地址可查。
 * 而且它就是**充值的到账信号本身**（PRD 决策 12）。
 *
 * **另两张的现状不一样，别混着读**：
 * - `Portfolio`：**量本身今天拿得到**——`positionValue + cash` 自算（`projectPredictionPortfolio`，
 *   ADR-0065 Addendum 19），顶栏账户下拉已经在渲它。原注写的「官方无合计口径」只否掉了**从 `/value` 取**
 *   （那返的是持仓市值、与 Position Value 同数），没否掉「自己加」。
 *   ⚠️ 但**本页刻意仍不加这张卡**：Addendum 19 的范围是那颗控件，补卡要另开票（别当漏做）。
 * - `Today's PnL`：**仍然不可能**——leaderboard `DAY.pnl` 语义官方未定义，且全 spec 无地址维度净值
 *   时间序列 ⇒ **% 无分母**。
 *
 * 卡名用**真名**：`Σ cashPnl` 实测 ≡ `currentValue − initialValue` ⇒ 它就是 **Unrealized PnL**，
 * 不是「Today's」也不是「Portfolio」。
 */
import type { ReactElement, ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";
import { Eye, EyeOff } from "lucide-react";

import type { PredictionPositionsSummary } from "@sigla/prediction";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import {
  formatCashUsd,
  formatSignedPercent,
  formatSignedUsd,
  formatUsd,
  maskable,
  pnlToneClass,
} from "./myPredictionsViewModel";

function StatCard({
  label,
  value,
  sub,
  subClassName,
  accessory,
}: {
  readonly label: ReactNode;
  readonly value: string;
  readonly sub?: string | undefined;
  readonly subClassName?: string | undefined;
  readonly accessory?: ReactNode;
}): ReactElement {
  return (
    <div className="bg-card rounded-container flex min-w-0 flex-col gap-2 px-[17px] py-[15px]">
      <div className="text-muted-foreground flex items-center gap-[7px]">
        <span className="text-label font-semibold">{label}</span>
        {accessory}
      </div>
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-foreground text-display-sm font-mono font-extrabold tracking-[-0.02em]">
          {value}
        </span>
        {sub !== undefined && (
          <span className={cn("text-body font-mono font-bold", subClassName)}>{sub}</span>
        )}
      </div>
    </div>
  );
}

export function SummaryCards({
  summary,
  cash,
  hideBalances,
  onToggleHideBalances,
}: {
  readonly summary: PredictionPositionsSummary;
  /** 账户 pUSD 余额；`null` = 还没读到 ⇒ 渲 `—`（不臆造 0：那会让用户以为钱没到）。 */
  readonly cash: BigNumber | null;
  readonly hideBalances: boolean;
  readonly onToggleHideBalances: () => void;
}): ReactElement {
  const { t } = useLingui();
  const money = maskable(hideBalances);
  const { unrealizedPnlPercent } = summary;

  return (
    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
      <StatCard
        label={<Trans>Cash</Trans>}
        // 余额未知渲 `—`：这里的 0 与「读不到」在用户眼里是两回事——刚充完钱的人看到 0 会以为钱丢了。
        value={cash === null ? "—" : money(formatCashUsd(cash))}
        // pUSD 不是 USDC：用户会问「为什么我的余额不叫 USDC」，在此一次说清（PRD user story 15）。
        sub={cash === null || hideBalances ? undefined : t`pUSD`}
        subClassName="text-muted-foreground"
      />
      <StatCard
        label={<Trans>Position Value</Trans>}
        value={money(formatUsd(summary.positionValue))}
        accessory={
          // 隐私眼睛复用 `useHideBalances`（@sigla/trade-settings）——**不新造本地开关**：
          // 两个都叫「藏数字」的开关是最差解；隐私是用户级偏好，该跨页一致。
          <Button
            type="button"
            variant="ghost"
            size="small"
            className="text-muted-foreground hover:text-foreground size-auto p-0"
            aria-label={hideBalances ? t`Show balances` : t`Hide balances`}
            aria-pressed={hideBalances}
            onClick={onToggleHideBalances}
          >
            {hideBalances ? <EyeOff className="size-[15px]" /> : <Eye className="size-[15px]" />}
          </Button>
        }
      />
      <StatCard
        label={<Trans>Unrealized PnL</Trans>}
        value={money(formatSignedUsd(summary.unrealizedPnl))}
        // % 已是百分数单位（domain 投影出来就是），这里**只格式化不再 ×100**。
        // 无成本可摊 → `unrealizedPnlPercent` 为 null ⇒ 不渲副值（渲 0% 是编造）。
        sub={
          hideBalances || unrealizedPnlPercent === null
            ? undefined
            : formatSignedPercent(unrealizedPnlPercent)
        }
        subClassName={pnlToneClass(summary.unrealizedPnl)}
      />
      <StatCard
        label={<Trans>Realized PnL</Trans>}
        value={money(formatSignedUsd(summary.realizedPnl))}
      />
    </div>
  );
}
