import type { ReactNode } from "react";
import type { MessageDescriptor } from "@lingui/core";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

import type { EarnTableOrdering } from "@sigla/lending";
import { EARN_NOT_APPLICABLE } from "@sigla/lending/shell";
import { Button } from "@sigla/uikit/ui/button";
import { Tooltip } from "@sigla/uikit/ui/tooltip";

import { tradeLink } from "@/platform/routing/appEntry";

/** 带说明的 N/A（官方 `borrowOnly.tooltip` / `noInterest.tooltip`）；无说明时纯文本。 */
export function NotApplicable({ hint }: { readonly hint?: ReactNode }) {
  if (hint === undefined) return <>{EARN_NOT_APPLICABLE}</>;
  return (
    <Tooltip content={hint} delayDuration={0}>
      <span className="cursor-help underline decoration-dotted underline-offset-2">
        {EARN_NOT_APPLICABLE}
      </span>
    </Tooltip>
  );
}

/**
 * 资产名：有 BASE/USDC 现货市场的跳该 spot 交易页（ADR-0024 coin），否则纯文本（USDC 自身恒不可点，同官方）。
 */
export function EarnAssetName({
  asset,
  tradeCoin,
}: {
  readonly asset: string;
  readonly tradeCoin: string | undefined;
}) {
  const { locale } = useParams({ from: "/$locale" });
  if (tradeCoin === undefined) return <span className="font-semibold">{asset}</span>;
  return (
    <Link {...tradeLink(locale, tradeCoin)} className="text-long font-medium hover:underline">
      {asset}
    </Link>
  );
}

/** 行内动作：链接样式按钮，禁用且有原因时挂 tooltip（官方 `Q`）。 */
export function EarnActionLink({
  label,
  accessibleName,
  testId,
  token,
  disabledReason,
  disabled,
  onClick,
}: {
  readonly label: ReactNode;
  readonly accessibleName: string;
  readonly testId: string;
  readonly token: number;
  readonly disabled: boolean;
  readonly disabledReason: MessageDescriptor | undefined;
  readonly onClick: (() => void) | undefined;
}) {
  const button = (
    <Button
      type="button"
      variant="link"
      size="small"
      disabled={disabled || onClick === undefined}
      data-testid={testId}
      data-token={token}
      aria-label={accessibleName}
      className="h-auto px-0 disabled:pointer-events-none"
      onClick={onClick}
    >
      {label}
    </Button>
  );
  return (
    <DisabledReasonTooltip reason={disabled ? disabledReason : undefined}>
      {button}
    </DisabledReasonTooltip>
  );
}

/** 禁用原因 tooltip：禁用按钮不派发指针事件，tooltip 挂在外层（同官方 hover 显示原因）；无原因原样渲染。 */
export function DisabledReasonTooltip({
  reason,
  children,
}: {
  readonly reason: MessageDescriptor | undefined;
  readonly children: ReactNode;
}) {
  const { i18n } = useLingui();
  if (reason === undefined) return <>{children}</>;
  return (
    <Tooltip content={i18n._(reason)} delayDuration={0}>
      <span className="inline-flex">{children}</span>
    </Tooltip>
  );
}

function SortIcon({ active, direction }: { readonly active: boolean; readonly direction: string }) {
  if (!active) return <ArrowUpDown aria-hidden="true" className="size-3" />;
  if (direction === "asc") return <ArrowUp aria-hidden="true" className="size-3" />;
  return <ArrowDown aria-hidden="true" className="size-3" />;
}

/** 可排序列头（官方全部列含 Action 都可排序）。 */
export function SortableColumnTitle<Column extends string>({
  column,
  label,
  ordering,
  onSort,
}: {
  readonly column: Column;
  readonly label: string;
  readonly ordering: EarnTableOrdering<Column>;
  readonly onSort: (column: Column) => void;
}) {
  const { t } = useLingui();
  return (
    <Button
      type="button"
      variant="ghost"
      size="small"
      aria-label={t({ message: `Sort by ${label}` })}
      className="-ml-2 gap-1 px-2 font-normal"
      onClick={() => onSort(column)}
    >
      {label}
      <SortIcon active={ordering.key === column} direction={ordering.direction} />
    </Button>
  );
}
