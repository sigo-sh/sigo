import { useState, type ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { Check, ChevronDown } from "lucide-react";

import { useLiveProbability, type DetailOutcomeRow, type GameOddsTier } from "@sigla/prediction";
import {
  formatCents,
  formatChancePercent,
  priceToCents,
  projectMarketLifecycle,
} from "@sigla/prediction/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { useGameOddsTierLabels } from "../gameOddsCopy";
import { OutcomePanel } from "./OutcomePanel";
import { outcomeRowLabel, outcomeSideLabel } from "./predictionDetailViewModel";

/**
 * 买入按钮的 tone——`outcome.isYesNo` 家族固定不随冷暖轴翻转，其余（game 三档行：moneyline 两队盘 /
 * spread / total，两侧是队名或线值）跟随（ADR-0139 §10 / SIGLA-804）。
 */
function buySideToneClass(isYesNo: boolean, side: "yes" | "no", active: boolean): string {
  if (isYesNo) {
    if (side === "yes") {
      return active
        ? "bg-outcome-yes hover:bg-outcome-yes/90 text-white"
        : "bg-outcome-yes/15 text-outcome-yes hover:bg-outcome-yes/25";
    }
    return active
      ? "bg-outcome-no hover:bg-outcome-no/90 text-white"
      : "bg-outcome-no/15 text-outcome-no hover:bg-outcome-no/25";
  }
  if (side === "yes") {
    return active
      ? "bg-long hover:bg-long/90 text-on-fill"
      : "bg-long/15 text-long hover:bg-long/25";
  }
  return active
    ? "bg-short hover:bg-short/90 text-on-fill"
    : "bg-short/15 text-short hover:bg-short/25";
}

/**
 * 一行 outcome = **一条二元腿**（market）：名 + 概率% + 两侧买入按钮 + 展开面板。
 * 三档行的名字**由壳拼**（自有档名 + 线值，PRD H4）——档名是我们的文案，domain 只给 key + 数值。
 * 点任一侧 → 票据切到该侧（multi 事件下这是唯一能交易非-headline 候选的入口）；点行的其余部分 → 展开面板。
 * 两侧价均取真实 token 价（WS 实时覆盖快照，未到价回退），No **非** 1−Yes 补数。
 */
function OutcomeListRow({
  outcome,
  tierLabels,
  activeTokenId,
  onSelectSide,
  expanded,
  onToggleExpanded,
}: {
  readonly outcome: DetailOutcomeRow;
  readonly tierLabels: Record<GameOddsTier, string>;
  readonly activeTokenId: string;
  readonly onSelectSide: (tokenId: string) => void;
  readonly expanded: boolean;
  readonly onToggleExpanded: () => void;
}): ReactElement {
  /** 行名 / 侧名：三档行印「自有档名 + 线值」，其余行照印自带名（`outcomeRowLabel`）。 */
  const label = outcomeRowLabel(outcome, tierLabels);
  const yesLabel = outcomeSideLabel(outcome.tier, outcome.yes);
  const noLabel = outcomeSideLabel(outcome.tier, outcome.no);
  const liveYes = useLiveProbability(outcome.yes.tokenId);
  const liveNo = useLiveProbability(outcome.no.tokenId);
  const yesPrice = liveYes ?? outcome.yes.price;
  const noPrice = liveNo ?? outcome.no.price;
  const isActiveRow = activeTokenId === outcome.yes.tokenId || activeTokenId === outcome.no.tokenId;
  const panelId = `outcome-panel-${outcome.marketId}`;
  /**
   * 该腿结算了没（Addendum 11）。**用快照价不用实时价**——已结算腿的 1/0 是 Gamma 随 `closed` 一起给的
   * 终局值，WS 上不会再有帧；拿实时价去判赢家反而可能读到停更前的最后一跳。
   *
   */
  const lifecycle = projectMarketLifecycle({
    isResolved: outcome.isResolved,
    sides: [outcome.yes, outcome.no],
  });

  return (
    <li
      className={cn(
        "border-border border-t first:border-t-0",
        (isActiveRow || expanded) && "bg-foreground/5",
      )}
    >
      <div className="relative flex items-center gap-3 px-[18px] py-3">
        {/*
         * 铺满整行的展开触发器：让整行可点（照稿）而无需给 <li> 挂 onClick——真 button 语义，键盘/AT 可达。
         * 行内文字 pointer-events-none 把点击透给它；买入按钮保留自己的 pointer events，故两类点击互不吃掉。
         *
         * 不用 uikit `Accordion`：其 `AccordionTrigger` 本身是 button，而本行的触发区里嵌着两个买入 button
         * （嵌套 button 非法）——交互意图对不上，非「没查清单就手搓」。
         */}
        <Button
          variant="ghost"
          onClick={onToggleExpanded}
          aria-expanded={expanded}
          // 收起时面板不挂载，故此时不能指向一个不存在的节点。
          aria-controls={expanded ? panelId : undefined}
          className={cn(
            "absolute inset-0 h-auto w-full rounded-none p-0",
            // 展开态不再给 hover 反馈（照稿：行已开时不再提示「可点」）。
            expanded ? "hover:bg-transparent" : "hover:bg-foreground/3",
          )}
        >
          <span className="sr-only">
            <Trans>Toggle details for {label}</Trans>
          </span>
        </Button>
        <span
          className="text-foreground text-body pointer-events-none relative min-w-0 flex-1 truncate font-semibold"
          data-testid="outcome-row-label"
        >
          {label}
        </span>
        <span className="text-foreground text-body-lg pointer-events-none relative shrink-0 font-mono font-bold tabular-nums">
          {formatChancePercent(yesPrice)}
        </span>
        {/* 已结算腿：买入按钮换成结算结果（multi 事件里单腿可先结算——留着两个必被拒的按钮，
            就是让用户对着一个「看上去还能点」的死盘）。赢家判不出 → 显 `—`，不猜。 */}
        {lifecycle.phase === "resolved" ? (
          <span
            className="text-primary text-label relative flex w-[184px] shrink-0 items-center justify-end gap-1.5 font-bold"
            data-testid="outcome-row-settled"
          >
            {/* ✓ 是 `aria-hidden` 的装饰 ⇒ 没有这句，读屏用户只听到一个孤零零的 `No`，
                与「这一侧输了」无从区分。 */}
            <span className="sr-only">
              <Trans>Settled — winning outcome:</Trans>
            </span>
            {lifecycle.winner?.label ?? "—"}
            <Check aria-hidden className="size-4" strokeWidth={3} />
          </span>
        ) : (
          <div className="relative flex w-[184px] shrink-0 gap-1.5">
            <Button
              onClick={() => onSelectSide(outcome.yes.tokenId)}
              aria-pressed={activeTokenId === outcome.yes.tokenId}
              className={cn(
                "text-label h-[38px] flex-1 font-bold",
                buySideToneClass(outcome.isYesNo, "yes", activeTokenId === outcome.yes.tokenId),
              )}
            >
              <Trans>Buy</Trans> {yesLabel} {formatCents(priceToCents(yesPrice))}
            </Button>
            <Button
              onClick={() => onSelectSide(outcome.no.tokenId)}
              aria-pressed={activeTokenId === outcome.no.tokenId}
              className={cn(
                "text-label h-[38px] flex-1 font-bold",
                buySideToneClass(outcome.isYesNo, "no", activeTokenId === outcome.no.tokenId),
              )}
            >
              <Trans>Buy</Trans> {noLabel} {formatCents(priceToCents(noPrice))}
            </Button>
          </div>
        )}
        <ChevronDown
          aria-hidden
          className={cn(
            "text-muted-foreground pointer-events-none relative size-4 shrink-0 transition-transform",
            expanded && "rotate-180",
          )}
        />
      </div>
      {expanded && <OutcomePanel panelId={panelId} outcome={outcome} />}
    </li>
  );
}

interface OutcomeListProps {
  readonly outcomes: readonly DetailOutcomeRow[];
  readonly activeTokenId: string;
  readonly onSelectSide: (tokenId: string) => void;
}

/**
 * outcome 列表（binary = 单行；multi = 候选行按 chance 降序；**game = 三档分组**
 * `Moneyline → Spread → Total`，每档全部候选、主线置顶——分组与序全在 domain 投影，这里照序渲）。
 * 每行两侧可选 → 驱动票据；每行可展开看详情面板。
 *
 * 展开态 = **单开手风琴**（展开一行自动收起其它行，页面不被多个盘口撑爆），纯 UI 态故只住壳内 useState，不进内核。
 */
export function OutcomeList({
  outcomes,
  activeTokenId,
  onSelectSide,
}: OutcomeListProps): ReactElement {
  const [expandedMarketId, setExpandedMarketId] = useState<string | null>(null);
  // 档名词表**取一次给全部行**（与行式赛事卡的三档表头同源，见 `gameOddsCopy`）。
  const tierLabels = useGameOddsTierLabels();

  return (
    <div className="bg-card rounded-container overflow-hidden">
      <div className="text-foreground border-border text-body border-b px-[18px] py-3 font-bold">
        {/* 与顶栏 HL 产品项「Outcomes」（预测市场）拆开：这里是 Polymarket 盘口的候选结果列表 */}
        <Trans context="prediction-outcome-list">Outcomes</Trans>
      </div>
      <ul className="m-0 list-none p-0">
        {outcomes.map((outcome) => (
          <OutcomeListRow
            key={outcome.marketId}
            outcome={outcome}
            tierLabels={tierLabels}
            activeTokenId={activeTokenId}
            onSelectSide={onSelectSide}
            expanded={expandedMarketId === outcome.marketId}
            onToggleExpanded={() =>
              setExpandedMarketId((current) =>
                current === outcome.marketId ? null : outcome.marketId,
              )
            }
          />
        ))}
      </ul>
    </div>
  );
}
