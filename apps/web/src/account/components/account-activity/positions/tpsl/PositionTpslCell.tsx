import type { JSX } from "react";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Pencil } from "lucide-react";

import type {
  PositionTpslFixedOrderSummary,
  PositionTpslMode,
  PositionTpslSummary,
} from "@sigla/perps";
import { Button } from "@sigla/uikit/ui/button";

import { AccountActivityDottedLink } from "../../AccountActivityTable";
import { MISSING_ACCOUNT_ACTIVITY_VALUE } from "../../panel/accountActivityTableFormatting";

function hasWholeTpsl(summary: PositionTpslSummary): boolean {
  return summary.wholeTp !== undefined || summary.wholeSl !== undefined;
}

function hasFixedTpsl(summary: PositionTpslSummary): boolean {
  return summary.fixedTpCount > 0 || summary.fixedSlCount > 0;
}

function hasPositionTpsl(summary: PositionTpslSummary): boolean {
  return hasWholeTpsl(summary) || hasFixedTpsl(summary);
}

// 带插值的文案走组件外纯函数 + `msg`：组件内 `t`…${}` 是带插值的 tagged template，React Compiler 不支持。
function fixedTpslTitle(i18n: I18n, fixedTpCount: number, fixedSlCount: number): string {
  return i18n._(msg`Fixed-size: ${fixedTpCount} TP · ${fixedSlCount} SL`);
}

function singleFixedPrice(
  summary: PositionTpslSummary,
  kind: PositionTpslFixedOrderSummary["kind"],
): string | undefined {
  return summary.fixedOrders.find((order) => order.kind === kind)?.triggerPrice;
}

function PositionTpslPrice({
  value,
  className,
}: {
  readonly value: string | undefined;
  readonly className: string;
}): JSX.Element {
  return (
    <span className={value ? className : "text-muted-foreground"}>
      {value ?? MISSING_ACCOUNT_ACTIVITY_VALUE}
    </span>
  );
}

function PricePair({
  tp,
  sl,
}: {
  readonly tp: string | undefined;
  readonly sl: string | undefined;
}): JSX.Element {
  return (
    <>
      <PositionTpslPrice value={tp} className="text-long" />
      <span className="text-muted-foreground">/</span>
      <PositionTpslPrice value={sl} className="text-short" />
    </>
  );
}

/** 价格对：有整仓单显示整仓价；否则仅一组 fixed 时直接显示它的触发价，多笔 fixed 只留 --/--（数量走 +N）。 */
function PositionTpslPricePair({
  summary,
}: {
  readonly summary: PositionTpslSummary;
}): JSX.Element {
  const showSingleFixedPrice =
    !hasWholeTpsl(summary) && summary.fixedTpCount <= 1 && summary.fixedSlCount <= 1;
  if (showSingleFixedPrice) {
    return <PricePair tp={singleFixedPrice(summary, "tp")} sl={singleFixedPrice(summary, "sl")} />;
  }
  return <PricePair tp={summary.wholeTp} sl={summary.wholeSl} />;
}

/**
 * 稿：单行「tp / sl」+ fixed 计数入口（+N，点状下划线）+ 12px 铅笔。
 * 价格对与铅笔同属一个按钮（官方 `-- / --` 文本本身可点，点击靶 ≥24px）；+N 是另一个入口，留在按钮外。
 */
export function PositionTpslCell({
  summary,
  onSetTpsl,
  onManageFixedTpsl,
}: {
  readonly summary: PositionTpslSummary;
  readonly onSetTpsl: (defaultMode: PositionTpslMode) => void;
  readonly onManageFixedTpsl: () => void;
}): JSX.Element {
  const { t, i18n } = useLingui();
  const hasAny = hasPositionTpsl(summary);
  const fixedTpCount = summary.fixedTpCount;
  const fixedSlCount = summary.fixedSlCount;
  const editLabel = hasAny ? t`Manage TP/SL` : t`Set TP/SL`;
  return (
    <div className="flex items-center gap-1 tabular-nums">
      <Button
        type="button"
        variant="ghost"
        size="small"
        className="text-foreground hover:text-foreground h-auto min-h-6 min-w-6 justify-start gap-1 rounded-none bg-transparent p-0 font-normal hover:bg-transparent"
        aria-label={editLabel}
        title={editLabel}
        onClick={() => onSetTpsl("entire")}
      >
        <PositionTpslPricePair summary={summary} />
        <Pencil className="text-muted-foreground ml-0.5 size-3 shrink-0" />
      </Button>
      {hasFixedTpsl(summary) && (
        <AccountActivityDottedLink
          className="ml-0.5 min-h-6"
          aria-label={t`Manage fixed-size TP/SL`}
          title={fixedTpslTitle(i18n, fixedTpCount, fixedSlCount)}
          onClick={onManageFixedTpsl}
        >
          {`+${String(fixedTpCount + fixedSlCount)}`}
        </AccountActivityDottedLink>
      )}
    </div>
  );
}
