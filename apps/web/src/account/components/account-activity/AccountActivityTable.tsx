import { useState, type ComponentProps, type JSX, type Key, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { DataTable, type DataTableColumn, type DataTableProps } from "@sigla/uikit";
import { cn } from "@sigla/uikit/lib/utils";
import { FlatButton } from "@sigla/uikit/ui/flat";
import { Tooltip } from "@sigla/uikit/ui/tooltip";

import { useAccountActivityCardLayout } from "./useAccountActivityCardLayout";

/** 卡片分支：撑满面板宽，不吃各表给桌面态的 `min-w-*`（那是横滚的来源）。 */
const CARD_FLUSH = "min-w-0 w-full";

/**
 * 表格分支首末列贴 12px 活动面板 gutter（与 Tab List 同一基线），盖掉 DataTable 缺省 `inset="panel"` 的
 * `--panel-p`（16px）；`cn` 的 tailwind-merge 按同 variant 让后者胜出。
 */
const TABLE_GUTTER = "[&_tr>*:first-child]:pl-3 [&_tr>*:last-child]:pr-3";

/**
 * 账户活动表的一列：直接取 uikit `DataTable` 的列类型（表头 / 移动端表头 / 表头属性 / 单元格渲染），
 * 各表不再各自重复声明一份 `Column` 接口。
 */
export type AccountActivityColumn<T> = DataTableColumn<T>;

/** 列头在列定义里占的那几项（`sortableTableHeader` 的产出即此形状）。 */
export type AccountActivityColumnHeader = Pick<
  AccountActivityColumn<unknown>,
  "header" | "mobileHeader" | "headerProps" | "cardSummary"
>;

/**
 * 账户活动表格统一以 12px 边缘 gutter 对齐 Tab，列间距仍由各表格自行控制。
 * 表头默认 `bg-card`：uikit DataTable 的 sticky 表头本身透明，面板滚动时内容行会从表头底下透出来
 * （标题与行文字叠印）；各活动表都躺在 trade-card 面板里，底色在这一处统一给。
 *
 * 空态（官方：表头无数据时也渲染，空态文案在表头下方，见
 * `docs/spikes/hl-account-panel-columns/FINDINGS.md`「tab」）：各表把空态块（`AccountActivityEmptyRows`
 * 一族）经 `emptyState` 交进来，桌面端由 uikit DataTable 渲成表头下一行跨全列；移动端卡片布局没有表头，
 * 无数据时只出空态块本身。加载中 / 错误态不走这里——各表仍自行提前返回。
 */
export function AccountActivityTable<T>({
  className,
  headerRowClassName,
  emptyState,
  cardToolbarActions,
  ...props
}: AccountActivityTableProps<T>): JSX.Element {
  const isCard = useAccountActivityCardLayout();
  const collapse = useCardCollapse();
  if (isCard && emptyState !== undefined && props.data.length === 0) {
    return <>{emptyState}</>;
  }
  return (
    <div
      data-account-activity-align="table"
      className={cn("min-w-0", isCard && "px-3 [&_dd]:px-0")}
    >
      {isCard && (
        <CardToolbar
          allExpanded={collapse.allExpanded}
          disabled={props.data.length === 0}
          onToggleAll={collapse.toggleAll}
          actions={cardToolbarActions}
        />
      )}
      <DataTable<T>
        {...props}
        density="dense"
        stickyHeader
        layout={isCard ? "card" : "table"}
        cardCollapse={collapse.cardCollapse}
        emptyState={emptyState}
        headerRowClassName={cn("bg-card", headerRowClassName)}
        className={cn(isCard ? CARD_FLUSH : [TABLE_GUTTER, className])}
      />
    </div>
  );
}

export type AccountActivityTableProps<T> = Omit<
  DataTableProps<T>,
  "layout" | "cardCollapse" | "density" | "stickyHeader" | "inset"
> & {
  /** 卡片态工具条里的批量动作（Close All / Cancel All）：批量动作只在工具条，不进单行卡。 */
  readonly cardToolbarActions?: ReactNode;
};

/**
 * 卡片折叠态：`expandAll` 是全局基线，`overrides` 记单卡手动切换（Expand All / Collapse All 会清空覆盖）。
 * 键是行 key，排序 / 数据刷新后保持。
 */
function useCardCollapse() {
  const { t } = useLingui();
  const [expandAll, setExpandAll] = useState(false);
  const [overrides, setOverrides] = useState<ReadonlyMap<Key, boolean>>(new Map());
  const isExpanded = (key: Key): boolean => overrides.get(key) ?? expandAll;
  return {
    allExpanded: expandAll,
    toggleAll: () => {
      setExpandAll(!expandAll);
      setOverrides(new Map());
    },
    cardCollapse: {
      isExpanded,
      onToggle: (key: Key) => {
        setOverrides(new Map(overrides).set(key, !isExpanded(key)));
      },
      expandLabel: t`Expand`,
      collapseLabel: t`Collapse`,
    },
  };
}

/** 卡片态工具条（官方：Expand All + 该表批量动作）。 */
function CardToolbar({
  allExpanded,
  disabled,
  onToggleAll,
  actions,
}: {
  readonly allExpanded: boolean;
  readonly disabled: boolean;
  readonly onToggleAll: () => void;
  readonly actions: ReactNode;
}): JSX.Element {
  return (
    <div className="flex items-center justify-end gap-3 py-2" data-testid="account-card-toolbar">
      <AccountActivityDottedLink disabled={disabled} onClick={onToggleAll}>
        {allExpanded ? <Trans>Collapse All</Trans> : <Trans>Expand All</Trans>}
      </AccountActivityDottedLink>
      {actions}
    </div>
  );
}

/**
 * 表内文字入口（列头 Close All / Cancel All、TP/SL 格的 fixed 计数）：稿是 muted + 点状下划线、
 * hover 回前景色，无底色。
 */
export function AccountActivityDottedLink({
  className,
  ...props
}: ComponentProps<typeof FlatButton>): JSX.Element {
  return (
    <FlatButton
      type="button"
      variant="ghost"
      size="small"
      className={cn(
        "text-muted-foreground hover:text-foreground h-auto p-0 underline decoration-dotted underline-offset-3 hover:bg-transparent",
        className,
      )}
      {...props}
    />
  );
}

/**
 * 带说明的列头（对齐官方 HL：列头文字点状下划线，hover 在上方浮出说明）。
 * 只包文字本身而不是整格，浮层以文字为中心对齐。
 */
export function AccountActivityHeaderTip({
  label,
  tip,
}: {
  readonly label: ReactNode;
  readonly tip: ReactNode;
}): JSX.Element {
  return (
    <Tooltip content={tip} side="top" delayDuration={0}>
      <span className="cursor-help underline decoration-dotted underline-offset-2">{label}</span>
    </Tooltip>
  );
}

/** 「PNL (ROE %)」列头：持仓表与余额表共用同一份官方说明。 */
export function PnlRoeHeaderTip(): JSX.Element {
  return (
    <AccountActivityHeaderTip
      label={<Trans>PNL (ROE %)</Trans>}
      tip={
        <Trans>
          Mark price is used to estimate unrealized PNL. Only trade prices are used for realized
          PNL.
        </Trans>
      }
    />
  );
}

/** 「Closed PNL」列头：成交历史与 TWAP 成交历史共用同一份官方说明。 */
export function ClosedPnlHeaderTip(): JSX.Element {
  return (
    <AccountActivityHeaderTip
      label={<Trans>Closed PNL</Trans>}
      tip={<Trans>Closed PNL includes fees and rebates</Trans>}
    />
  );
}
