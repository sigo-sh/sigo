import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { ArrowDownRight, ArrowUpRight, Clock } from "lucide-react";

import type { UpDownPredictionCardView } from "@sigla/prediction";
import { formatCents, formatVolume } from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";

import { PredThumb } from "../../PredThumb";
import { useCountdown } from "../../useCountdown";
import { useUpDownTitle } from "../../useUpDownTitle";
import { FavoriteStar } from "../FavoriteStar";
import { PREDICTION_CARD_SHELL } from "./predictionCardShell";
import { ProbGauge } from "./ProbGauge";

/** Up/Down 大按钮（只读价；照 mockup `CMUpDownBtn`，走语义色 long/short，不写死 hex）。 */
function UpDownButton({
  dir,
  cents,
}: {
  readonly dir: "up" | "down";
  readonly cents: string;
}): ReactElement {
  const up = dir === "up";
  return (
    <div
      className={cn(
        "rounded-container text-body flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 font-bold tabular-nums",
        up ? "bg-long/15 text-long" : "bg-short/15 text-short",
      )}
      data-testid={`updown-${dir}-button`}
    >
      {up ? <ArrowUpRight className="size-[15px]" /> : <ArrowDownRight className="size-[15px]" />}
      <span>{up ? <Trans>Up</Trans> : <Trans>Down</Trans>}</span>
      <span>{cents}</span>
    </div>
  );
}

/**
 * 「实时」LIVE 徽（照官网卡，**不接** HL allMids 现价数字，PRD D6）。
 * **updown 卡专属**：binary/multi 卡（hit-price / above-below / range）刻意不显 LIVE——它们非滚动
 * live-window 盘，无「当前窗口」语义（票 11 决策）。由窗口态派生（见 `isLive`），非 hardcode。
 */
function LiveBadge(): ReactElement {
  return (
    <span className="text-short inline-flex items-center gap-1 font-semibold">
      <span className="bg-short size-1.5 animate-pulse rounded-full" />
      <Trans>LIVE</Trans>
    </span>
  );
}

/**
 * UpDownCard — crypto `up-or-down` 盘的专属卡（票 07，照 mockup `CMCard` updown 分支）。
 *
 * Up/Down 大按钮（价）+ %Up 半环 gauge + 窗口倒计时（真实 `endDate`）+ LIVE 徽 + volume。
 * 走 uikit token（ADR-0061）；渲染性能靠 React Compiler（不手动 memo）。**不接 HL 现价**（PRD D6）。
 */
export function UpDownCard({ card }: { card: UpDownPredictionCardView }): ReactElement {
  const countdown = useCountdown(card.endDateIso);
  // 简洁本地化标题（票 17）：`BTC Up or Down 5m`，非 gamma 冗长 instance 串；未知资产回退 card.title。
  const title = useUpDownTitle(card.ticker, card.cadence, card.title);
  // LIVE 徽 = 交易窗口仍开，**与倒计时同源**（票 11）：`useCountdown` 窗口一到点即返 null，两者一起消失
  // ——绝不再出现「倒计时没了还常亮 LIVE」的假象。BFF 已把网格收成 live 集（票 10），此处再兜住展示期内窗口结束。
  const isLive = countdown !== null;
  return (
    <article className={PREDICTION_CARD_SHELL}>
      {/* header：缩略图 + 标题 + %Up 半环 */}
      <div className="flex items-start gap-3">
        <PredThumb imageUrl={card.imageUrl} />
        <h3 className="text-foreground text-body-lg m-0 line-clamp-2 min-w-0 flex-1 leading-[1.3] font-semibold tracking-[-0.01em]">
          {title}
        </h3>
        {/* 副标题印 `Up` 而非 `chance`，配色也只有涨跌两档（照稿 `crypto-surface.jsx` UpDownGauge） */}
        <ProbGauge chance={card.upChance} caption={<Trans>Up</Trans>} tone="updown" />
      </div>

      {/* Up / Down 大按钮（只读价） */}
      <div className="mt-auto flex gap-2">
        <UpDownButton dir="up" cents={formatCents(card.upCents)} />
        <UpDownButton dir="down" cents={formatCents(card.downCents)} />
      </div>

      {/* footer：LIVE + volume + 窗口倒计时 */}
      <div className="border-border text-muted-foreground text-label flex items-center gap-3 border-t pt-2.5 font-medium">
        {isLive && <LiveBadge />}
        <span className="text-foreground/80 ml-auto font-semibold">
          <Trans>{formatVolume(card.volume)} Vol.</Trans>
        </span>
        {countdown && (
          <span className="bg-fill-2 text-foreground rounded-control text-caption inline-flex items-center gap-1 px-1.5 py-0.5 font-mono font-bold tabular-nums">
            <Clock className="text-muted-foreground size-[11px]" />
            {countdown}
          </span>
        )}
        <FavoriteStar eventId={card.eventId} />
      </div>
    </article>
  );
}
