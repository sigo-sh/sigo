import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";
import { ArrowDown, ArrowUp, Minus } from "lucide-react";

import type { BeatDirection } from "@sigla/prediction";
import { beatDelta, formatBeatDelta, formatUnderlyingPrice } from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";

import { directionToneClass } from "./beatTone";
import { formatWindowRange } from "./windowRangeLabel";

/**
 * 胜负 → 图标 / 底色，一张表定死（与 Instance strip 的 `PILL_VIEW` 同构）。色走 token，不写死 hex。
 *
 * **方向未知**（缺任一侧价）不在表里——它不渲圆盘：借 `flat` 的横杠会把「算不出来」
 * 画成「恰好持平」，那是两件事（US 8 / US 25）。
 */
const OUTCOME_VIEW = {
  up: { Icon: ArrowUp, tint: "bg-long/15" },
  down: { Icon: ArrowDown, tint: "bg-short/15" },
  flat: { Icon: Minus, tint: "bg-fill-2" },
} as const;

interface UpDownOutcomeCardProps {
  /** 这一盘的结论（`windowOutcome` 的唯一那份派生，由调用方传入——卡不自己再算一遍）。 */
  readonly outcome: BeatDirection | null;
  readonly beatPrice: BigNumber | null;
  readonly closePrice: BigNumber | null;
  /** 窗口区间两端（ms）。任一端缺 → 区间显 `—`，卡照常渲染。 */
  readonly windowStartMs: number | null;
  readonly windowEndMs: number | null;
}

/**
 * UpDownOutcomeCard — 已结算窗**冷加载**时 Price 档的落地物（票 06 / PRD D3）：
 * Outcome 大箭头 + Price to Beat / Final Price / 差值 + 窗口区间。
 *
 * 🔴 **这里刻意不画曲线**，而且理由不是「拿不到」，是「拿得到但不能用」：唯一可得的历史
 * （`price-history`）经数值指纹实锤是 BTCUSDT 源，与 Chainlink 持续背离 $50–85，拿它配
 * Chainlink 的 Price to Beat 参考线，就是把官网那个「整条曲线不与参考线相交」的 bug 抄进来
 * （ADR-0065 A-9.2；本票把该决策的射程从冷加载边缘态扩到历史回看主路径）。
 * **Prob 档照常有真曲线**——概率历史是同源真数据。
 *
 * 数据**零新来源**：全部来自已有的 `crypto-price` 代理响应与已有的域函数。
 * 任一读数取不到 → 该项显 `—`，卡照常渲染（降级是一等公民，US 25）。
 */
export function UpDownOutcomeCard({
  outcome,
  beatPrice,
  closePrice,
  windowStartMs,
  windowEndMs,
}: UpDownOutcomeCardProps): ReactElement {
  // 差值只在卡里出一个读数；方向不再自己算——`outcome` 就是它（`windowOutcome` 在已结算态即此式）。
  const delta = beatDelta(closePrice, beatPrice);
  const view = outcome === null ? null : OUTCOME_VIEW[outcome];
  const range = formatWindowRange(windowStartMs, windowEndMs);
  const tone = directionToneClass(outcome);

  return (
    /* `h-full` 而非 `min-h`：本卡是恒高图区 `ChartBox` 的第五个分支，高度归盒子管（A-17）。 */
    <div
      className="border-border rounded-container flex h-full flex-col items-center justify-center gap-3.5 border p-5 text-center"
      data-testid="window-outcome-card"
    >
      {view !== null && (
        <span
          className={cn("flex size-12 items-center justify-center rounded-full", view.tint, tone)}
          aria-hidden="true"
        >
          <view.Icon size={26} strokeWidth={2.4} />
        </span>
      )}
      {/* 🔴 **这里不再写 `Outcome:`**（Addendum 11）：结论归侧栏那张结束卡（它读的是裁决 / 窗口结果），
          本卡只回答「为什么是这个结论」——三个价格读数 + 方向色。同屏两处写同一个结论，一旦两个真相源
          背离（本卡是 crypto-price 代理，侧栏优先取链上裁决）就会当场打架。 */}
      <span className="text-muted-foreground text-label font-mono tabular-nums">
        {range ?? "—"}
      </span>
      <dl className="flex flex-wrap items-start justify-center gap-x-8 gap-y-3">
        <OutcomeStat
          label={<Trans>Price to Beat</Trans>}
          value={beatPrice === null ? "—" : formatUnderlyingPrice(beatPrice)}
          testId="outcome-card-price-to-beat"
        />
        <OutcomeStat
          label={<Trans>Final Price</Trans>}
          value={closePrice === null ? "—" : formatUnderlyingPrice(closePrice)}
          testId="outcome-card-final-price"
        />
        <OutcomeStat
          label={<Trans>vs Price to Beat</Trans>}
          value={delta === null || outcome === null ? "—" : formatBeatDelta(delta, outcome)}
          tone={tone}
          testId="outcome-card-delta"
        />
      </dl>
    </div>
  );
}

/** 卡上的一格读数（标签在上、值在下）。取不到的项由调用方传 `—`，格子照常在位。 */
function OutcomeStat({
  label,
  value,
  tone,
  testId,
}: {
  readonly label: ReactElement;
  readonly value: string;
  readonly tone?: string;
  readonly testId: string;
}): ReactElement {
  return (
    <div className="flex flex-col items-center gap-0.5">
      <dt className="text-muted-foreground text-caption font-medium">{label}</dt>
      <dd
        className={cn("text-title m-0 font-mono font-bold tabular-nums", tone ?? "text-foreground")}
        data-testid={testId}
      >
        {value}
      </dd>
    </div>
  );
}
