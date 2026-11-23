// `strategy.backtest` 卡（SIGLA-1876，`run_backtest`）：标题 = 市场 · 区间，副行 = 策略名 · 版本，4 个数（Return / Max drawdown /
// Win rate / Trades，同策略摘要抽屉）+ 权益迷你线；失败时写人话（同策略页回测列表），行号有就带上、不露错误码。数字照抄 tool 结果的
// 十进制串，只做定位数格式化，不在壳里重算（2026-11-18 策略 UI 评审第 4 批，稿 `web-bot-chat` thread = strategy）。
// 有会话时（SIGLA-2189）卡片主体可点（打开策略抽屉），下面一行常用操作；接线在 `BotStrategyBacktestCardConnected`。
// 4 个数下面一行前 70% / 后 30% 的收益与过拟合提示（SIG-198，`BotBacktestSampleSplit`）。
import type { ReactNode } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { FlaskConical } from "lucide-react";

import type { StrategyBacktestCard, StrategyBacktestCardError } from "@sigla/agent-tooling";
import { formatPercent, withThousands } from "@sigla/shared-kernel";
import { backtestFailureLabel } from "@sigla/strategy/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { closeSeriesPoints } from "@/platform/sparkline/sparkline";
import { LastSpan } from "@/platform/strategy/StrategyBadges";
import { marketLabel } from "@/platform/strategy/strategyDisplay";

import { threadCardKey } from "../threadCards";
import { BotBacktestSampleSplit } from "./BotBacktestSampleSplit";
import { CardBadge } from "./CardBadge";
import { signedFigure } from "./signedFigure";

const SPARKLINE = { width: 72, height: 24 } as const;

function Metric({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="min-w-0">
      <span className="text-muted-foreground text-label block leading-4">{label}</span>
      {children}
    </span>
  );
}

/** 回测出错：一句人话（同策略页回测列表），脚本错误有行号就带上；错误码留在完整报告里。 */
function BacktestFailure({ code, line }: StrategyBacktestCardError) {
  const { t, i18n } = useLingui();
  const reason = i18n._(backtestFailureLabel(code));
  return (
    <span className="text-label block leading-4">
      <span className="text-destructive font-medium">{t`Backtest failed`}</span>
      <span className="text-muted-foreground">
        {" · "}
        {line === null
          ? reason
          : i18n._(msg({ message: `${ph({ reason })}, line ${ph({ line })}` }))}
      </span>
    </span>
  );
}

/** 百分比两位小数（照抄的四位小数串只做定位数格式化）；缺席为「—」。 */
const pct = (value: string | null) =>
  value === null ? "—" : `${withThousands(formatPercent(value, 2))}%`;

function BacktestMetrics({ card }: { card: StrategyBacktestCard }) {
  const { t } = useLingui();
  const { totalReturnPct, maxDrawdownPct, winRatePct, tradeCount } = card;
  if (totalReturnPct === null || maxDrawdownPct === null) return null;
  const total = signedFigure(formatPercent(totalReturnPct, 2), "%");
  return (
    <span className="grid grid-cols-4 gap-3">
      <Metric label={t`Return`}>
        <span className={cn("text-body leading-5", total.className)}>{total.text}</span>
      </Metric>
      <Metric label={t`Max drawdown`}>
        <span className="text-body leading-5">{pct(maxDrawdownPct)}</span>
      </Metric>
      <Metric label={t`Win rate`}>
        <span className="text-body leading-5">{pct(winRatePct)}</span>
      </Metric>
      <Metric label={t({ message: "Trades", context: "trade-count" })}>
        <span className="text-body leading-5">{String(tradeCount ?? 0)}</span>
      </Metric>
    </span>
  );
}

export function BotStrategyBacktestCard({
  card,
  onOpen,
  actions,
}: {
  card: StrategyBacktestCard;
  /** 点卡片主体（打开策略抽屉）；不给则不可点。 */
  onOpen?: () => void;
  /** 卡片下方的常用操作（Full report / Paper trade）。 */
  actions?: ReactNode;
}) {
  const { t, i18n } = useLingui();
  const points = card.status === "completed" ? closeSeriesPoints(card.equity, SPARKLINE) : null;
  const total = card.totalReturnPct === null ? null : signedFigure(card.totalReturnPct, "%");
  const span = { from: Date.parse(card.from), to: Date.parse(card.to) };
  const liquidations = card.liquidations ?? 0;
  return (
    <div
      data-testid={`bot-card-${threadCardKey(card)}`}
      className={cn(
        "bg-fill-2 rounded-container relative flex flex-col gap-2.5 px-3 py-2.5",
        // 稿 `web-bot-chat`：卡片本身是 --fill-2，悬停加深到 --fill（--fill-3 比 --fill-2 更淡，会显得变暗）
        onOpen !== undefined && "hover:bg-fill",
      )}
    >
      {onOpen === undefined ? null : (
        // 盖满卡片的透明命中区（稿：整卡可点、内容照常排版）；hover 底色在卡片本身，Full report / Paper trade 那行压在它上面
        <Button
          variant="ghost"
          onClick={onOpen}
          aria-label={i18n._(msg({ message: `Open ${ph({ name: card.strategyName })} details` }))}
          className="rounded-container absolute inset-0 h-auto p-0 hover:bg-transparent"
        />
      )}
      <span className="flex gap-3">
        <FlaskConical className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="flex items-start gap-3">
            <span className="min-w-0 flex-1">
              <span className="text-body block truncate leading-5 font-medium">
                {`${marketLabel(card)} · `}
                <LastSpan range={span} />
              </span>
              <span className="text-muted-foreground text-label flex items-center gap-1.5 leading-4">
                <span className="truncate">{`${card.strategyName} · v${String(card.versionNumber)}`}</span>
                {card.truncated && <CardBadge>{t`Truncated`}</CardBadge>}
                {liquidations > 0 && (
                  <CardBadge>
                    {i18n._(msg({ message: `Liquidated ${ph({ liquidations })}×` }))}
                  </CardBadge>
                )}
              </span>
            </span>
            {points !== null && (
              <svg
                className={cn("shrink-0", total?.className ?? "text-muted-foreground")}
                width={SPARKLINE.width}
                height={SPARKLINE.height}
                viewBox={`0 0 ${SPARKLINE.width} ${SPARKLINE.height}`}
                fill="none"
                aria-hidden="true"
              >
                <polyline
                  points={points}
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            )}
          </span>
          {card.error === null ? (
            <>
              <BacktestMetrics card={card} />
              <BotBacktestSampleSplit card={card} />
            </>
          ) : (
            <BacktestFailure {...card.error} />
          )}
        </span>
      </span>
      {actions === undefined ? null : <div className="relative flex gap-2 pl-7">{actions}</div>}
    </div>
  );
}
