import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { ArrowDown, ArrowUp, Minus } from "lucide-react";

import type { BeatDirection } from "@sigla/prediction";
import { cn } from "@sigla/uikit";

import { directionToneClass } from "./beatTone";
import { GoToLiveMarketLink } from "./GoToLiveMarketLink";

/**
 * 胜负 → 图标 / 淡底色，一张表定死（与图区 `UpDownOutcomeCard` 的 `OUTCOME_VIEW`、instance pill
 * 的 `PILL_VIEW` 同构）。色走 token，不写死 hex。
 *
 * **方向未知**（缺任一侧价）不在表里——它借 `flat` 的横杠，但结论词会显 `—`：把「算不出来」
 * 画成「恰好持平」是两件事（US 8 / US 25）。
 */
const OUTCOME_VIEW = {
  up: { Icon: ArrowUp, tint: "bg-long/15" },
  down: { Icon: ArrowDown, tint: "bg-short/15" },
  flat: { Icon: Minus, tint: "bg-fill-2" },
} as const;

/**
 * UpDownClosedCard —— updown 盘**已结算**时顶替下单票据的侧栏卡（ADR-0065 A-18 D8，照稿
 * `UDOutcomeCard`）。
 *
 * 🔴 **不复用三 kind 通用的 `MarketClosedCard`**（✓ + primary 色 + 无按钮）：稿给 updown 的是
 * 方向语义——↑/↓ 箭头 + 按涨跌上色的结论词 + 整宽回归入口，四处都不同 = 另一张卡。往通用卡上
 * 堆四个 variant 开关只会得到一个满是分支的壳。
 *
 * ⚠️ **只管 `resolved`**：`awaitingResolution`（交易已终结、结果未落地）仍走 `MarketClosedCard`
 * 的沙漏档——稿压根没画那一态，而它的语义是「还没有结论」，套不进这张以结论为主体的卡。
 *
 * 沿用 `market-closed-card` / `market-closed-outcome` 两个 testid：既有 e2e 量的是「盘终结时
 * 侧栏出没出结论卡」，那条判据没变，换 testid 只会让闸失联。
 */
export function UpDownClosedCard({
  outcome,
  outcomeLabel,
  title,
  windowRange,
  liveTargetSlug,
}: {
  /** 这一盘的结论（`windowOutcome` 的那份派生，由调用方传入——卡不自己再算一遍）。 */
  readonly outcome: BeatDirection | null;
  /** 赢家 label（`Up` / `Down`）。**取自赢家 token 自己**，不靠 index / 名字猜侧（CONTEXT §isYesNo）。 */
  readonly outcomeLabel: string | null;
  /** 事件标题（`BTC Up or Down 5m`）——副标题的前半截，标明是哪一盘。 */
  readonly title: string;
  /** 窗口区间；`null` = 两端缺一 ⇒ 副标题只出标题，不渲半截区间。 */
  readonly windowRange: string | null;
  /** `null` = 本页就是 live 窗（或 slug 解不开）⇒ 不出回归按钮。 */
  readonly liveTargetSlug: string | null;
}): ReactElement {
  const { Icon, tint } = OUTCOME_VIEW[outcome ?? "flat"];
  return (
    <section
      className="bg-card rounded-container flex flex-col items-center gap-3.5 px-5 py-6 text-center"
      data-testid="market-closed-card"
    >
      <span
        className={cn(
          "flex size-12 items-center justify-center rounded-full",
          tint,
          directionToneClass(outcome),
        )}
        aria-hidden="true"
      >
        <Icon size={26} strokeWidth={2.4} />
      </span>
      <div className="flex flex-col gap-1.5">
        <span
          className={cn(
            "text-title-lg leading-tight font-extrabold tracking-[-0.01em]",
            directionToneClass(outcome),
          )}
          data-testid="market-closed-outcome"
        >
          {/* 判不出赢家（平局 / 缺价）→ `—`，**不猜任何一方赢**。 */}
          <Trans>Outcome: {outcomeLabel ?? "—"}</Trans>
        </span>
        <span className="text-muted-foreground text-label leading-relaxed">
          {windowRange === null ? title : `${title} · ${windowRange}`}
        </span>
      </div>
      {/* 侧栏这处回归入口与读数行尾那处**语义不同**（稿两处都有）：票据被本卡顶替后，这里就是
          「下一步该做什么」的主 CTA 位；行尾那个是读数旁的顺手入口。 */}
      {liveTargetSlug !== null && (
        <GoToLiveMarketLink
          targetSlug={liveTargetSlug}
          variant="cta"
          testId="closed-card-go-to-live"
        />
      )}
    </section>
  );
}
