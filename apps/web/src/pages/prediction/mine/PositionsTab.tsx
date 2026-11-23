/**
 * PositionsTab — 持仓表（Market / Outcome / Cost / To Win / Value+PnL）+ All/Profit/Loss 筛选。
 *
 * **无 Action 列**（稿子的 Sell / Close / Share 已砍，ADR-0065 Addendum 6 I-9）：全是写路径，
 * 且稿里 Sell/Close 本就只跳详情页、却跳去一张 Sell 被禁用的票据 ⇒ 同一跳转印三遍。
 * 本页**唯一能兑现的动作**是「行可点 → 跳事件详情页」。
 *
 * 筛选跑在**全集**上（`usePredictionPositions` 已续拉至不满）——官方**没有任何按盈亏筛选的
 * 服务端参数**（`sortBy=CASHPNL` 是排序不是过滤）⇒ 要让筛选诚实，就必须握全集（ticket 04）。
 */
import type { ReactElement } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";

import type { PredictionPosition } from "@sigla/prediction";
import { withThousands } from "@sigla/shared-kernel";
import { BALANCE_MASK } from "@sigla/trade-settings";
import { cn } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";

import { PredThumb } from "../PredThumb";
import {
  formatSignedPercent,
  formatSignedUsd,
  formatUsd,
  maskable,
  pnlToneClass,
} from "./myPredictionsViewModel";
import { POSITION_FILTERS, type PositionFilter } from "./positionFilter";
import { TableHeadCell } from "./TableHeadCell";

/** 表格网格：照稿 `MP_GRID` 去掉 Action 列（该列整列已砍）。 */
const GRID = "grid-cols-[minmax(0,2.4fr)_100px_108px_108px_148px]";

/**
 * 筛选档的展示文案。
 *
 * `PositionFilter` 的字面量是**domain key**（进不了用户的眼睛），展示必须走 catalog——
 * 直接渲 `{filter}` 会让 "All"/"Profit"/"Loss" 在 9 个 locale 里全是英文，且 `jsx-no-literals`
 * 拦不住表达式（lint 静默、翻译静默漏）。
 */
function useFilterLabels(): Record<PositionFilter, string> {
  const { t } = useLingui();
  return {
    All: t`All`,
    Profit: t`Profit`,
    Loss: t`Loss`,
  };
}

function PositionRow({
  position,
  locale,
  hideBalances,
}: {
  readonly position: PredictionPosition;
  readonly locale: string;
  readonly hideBalances: boolean;
}): ReactElement {
  const { settlement } = position;
  const money = maskable(hideBalances);

  const marketCell = (
    <span className="flex min-w-0 items-center gap-[11px]">
      {/* `icon` 空串占实测 23% ⇒ PredThumb 自带占位兜底（entity 已把空串归一为 null）。 */}
      <PredThumb imageUrl={position.icon} />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-foreground text-body truncate leading-[1.3] font-semibold">
          {position.title}
        </span>
        <span className="text-muted-foreground text-label truncate font-medium">
          {/* 份额 + 均价（`avgPrice` 是 4dp 展示值——只许原样显示，禁反算成本）。
           **不打码**：ticket 03 的打码范围是金额（Cost / To Win / Value / PnL），份额不是盈亏。 */}
          {/* eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 份额（shares）数量不是 quote 金额；原 toFormat 按 ADR-0168 改走 toFixed + withThousands */}
          {`${withThousands(position.size.toFixed(2))} @ ${withThousands(position.avgPrice.toFixed(4))}`}
        </span>
      </span>
    </span>
  );

  return (
    <div className={cn("hover:bg-fill/50 grid items-center gap-3.5 px-4 py-[13px]", GRID)}>
      {/* 行可点 → 事件详情页：本页唯一能兑现的动作。缺 eventSlug（无处可跳）→ 退化成静态行，不给死链。 */}
      {position.eventSlug ? (
        <Link
          to="/$locale/prediction/markets/$eventSlug"
          params={{ locale, eventSlug: position.eventSlug }}
          className="flex min-w-0 items-center text-left"
        >
          {marketCell}
        </Link>
      ) : (
        marketCell
      )}

      {/* 🔴 `outcome` 是任意字符串（实测含 Over/Under/队名）⇒ **配色不从 label 猜 Yes/No**：
          统一中性色，语义靠 label 本身说。 */}
      <span className="flex min-w-0 flex-col items-start gap-1">
        <Badge variant="secondary" className="max-w-full truncate">
          {position.outcome}
        </Badge>
        {/* ticket 05 / FINDINGS §7 的裁决：标「**Settled**」+ 按 `curPrice` 分赢/输两态
            （实测两侧都会 `redeemable:true`）。
            🔴 **「Settled」这个词不能省**：光一个绿色的「Won」在 Value 列旁边，读起来像
            「当前正赢着」——那正是本票要杀的「假装它还在波动」。先说已结算，再说赢输。 */}
        {settlement && (
          <Badge
            variant="default"
            color={settlement === "won" ? "green" : "default"}
            className="max-w-full truncate"
          >
            {settlement === "won" ? <Trans>Settled · Won</Trans> : <Trans>Settled · Lost</Trans>}
          </Badge>
        )}
      </span>

      {/* Cost = `initialValue`（**权威成本**；`size × avgPrice` 对不上，禁反算）。 */}
      <span className="text-foreground text-body text-right font-mono font-semibold">
        {money(formatUsd(position.initialValue))}
      </span>

      {/* To Win = 该腿若赢的兑付额（entity 派生）。已定局的输家侧赢不了了 ⇒ 显 `—` 而非 $0：
          「不可能」与「$0」是两回事。 */}
      <span className="text-foreground text-body text-right font-mono font-semibold">
        {settlement === "lost" ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          money(formatUsd(position.toWin))
        )}
      </span>

      {/* Value + PnL。
          🔴 已结算行的盈亏**已定死**（`curPrice` 钉死 1/0、盘口已拆，FINDINGS §7）⇒ 多渲一行
          「Final」静态标注，明说这个数不会再动。未结算行**没有**这行——两者视觉上必须能分开，
          否则一个 15s 会变的数和一个永远不变的数长得一模一样。 */}
      <span className="flex flex-col items-end gap-px">
        <span className="text-foreground text-body font-mono font-bold">
          {money(formatUsd(position.currentValue))}
        </span>
        <span className={cn("text-label font-mono font-bold", pnlToneClass(position.cashPnl))}>
          {hideBalances
            ? BALANCE_MASK
            : `${formatSignedUsd(position.cashPnl)} (${formatSignedPercent(position.percentPnl)})`}
        </span>
        {settlement && (
          <span className="text-muted-foreground text-caption font-medium">
            <Trans>Final</Trans>
          </span>
        )}
      </span>
    </div>
  );
}

export function PositionsTab({
  positions,
  filter,
  onFilterChange,
  locale,
  hideBalances,
}: {
  /** **已筛选后**的行（筛选在全集上跑，见 `filterPositions`）。 */
  readonly positions: readonly PredictionPosition[];
  readonly filter: PositionFilter;
  readonly onFilterChange: (filter: PositionFilter) => void;
  readonly locale: string;
  readonly hideBalances: boolean;
}): ReactElement {
  const labels = useFilterLabels();
  return (
    <div className="flex flex-col gap-3">
      {/* 下拉照壳内既有做法（portfolio `ActivityControls` 是先例）——不手搓 `<details>`（旧坑）。 */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="secondary"
            size="small"
            className="text-body h-[34px] w-fit gap-2 px-3 font-semibold"
          >
            {labels[filter]}
            <ChevronDown className="text-muted-foreground size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-[150px]">
          {POSITION_FILTERS.map((option) => (
            <DropdownMenuItem
              key={option}
              selected={option === filter}
              onSelect={() => onFilterChange(option)}
            >
              {labels[option]}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <div className="bg-card rounded-container overflow-hidden">
        <div className={cn("border-border grid gap-3.5 border-b px-4 py-[11px]", GRID)}>
          <TableHeadCell>
            <Trans context="prediction-market-column">Market</Trans>
          </TableHeadCell>
          <TableHeadCell>
            <Trans context="prediction-outcome-column">Outcome</Trans>
          </TableHeadCell>
          <TableHeadCell align="right">
            <Trans>Cost</Trans>
          </TableHeadCell>
          <TableHeadCell align="right">
            <Trans>To win</Trans>
          </TableHeadCell>
          <TableHeadCell align="right">
            <Trans context="position-current-value">Value</Trans>
          </TableHeadCell>
        </div>

        {positions.length === 0 ? (
          // 筛没了 ≠ 没持仓（后者由 `PredictionAccountState` 的空态说，且要区分「地址没接对」）。
          <div className="text-muted-foreground text-body py-10 text-center">
            <Trans>No positions match this filter</Trans>
          </div>
        ) : (
          positions.map((position, index) => (
            <div
              key={position.asset}
              className={cn(index > 0 && "border-border border-t")}
              data-testid="prediction-position-row"
            >
              <PositionRow position={position} locale={locale} hideBalances={hideBalances} />
            </div>
          ))
        )}
      </div>
    </div>
  );
}
