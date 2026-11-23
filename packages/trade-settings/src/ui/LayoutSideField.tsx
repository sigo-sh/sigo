/**
 * 布局左右选择——两张预览卡（下单区在右 / 在左）。
 *
 * 迷你线框还原真实 `TradeLayout` 列排布（对齐 Binance「Order Mode」预览）：
 * 图表(蜡烛) · 盘口(红卖/绿买细条) · 下单区(绿买块/红卖块)，右/左镜像
 * （与 TradeLayout 的 `flex-row-reverse` 一致）。色全走 `var(--long/--short)` 跟随当前配色档。
 * 固定尺寸走 Tailwind spacing（3px=`w-0.75`、2px=`h-0.5`）；下单区 20%=`w-1/5`；数据驱动的高/宽 % 与盘口 18% 仍内联。
 */
import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import { Check } from "lucide-react";

import { cn } from "@sigla/uikit/lib/utils";

import { tradeSettingsStore, useLayoutSide, type LayoutSide } from "../store/tradeSettingsStore";
import { SettingsSection } from "./SettingsSection";

// 图表区蜡烛（高度 % + 涨跌）——静态提模块作用域，避免每次渲染重建。
const CANDLES: readonly { readonly h: number; readonly up: boolean }[] = [
  { h: 50, up: true },
  { h: 78, up: false },
  { h: 40, up: true },
  { h: 64, up: true },
  { h: 48, up: false },
  { h: 72, up: false },
  { h: 56, up: true },
  { h: 38, up: false },
];
/** 图表区：主区蜡烛（flex-1 最宽）。 */
const CHART_MINI = (
  <div className="bg-muted flex h-full flex-1 items-end justify-center gap-0.5 rounded-xs p-1">
    {CANDLES.map((c, i) => (
      <span
        key={i}
        className="w-0.75 shrink-0 rounded-xs"
        style={{
          height: `${c.h}%`,
          background: c.up ? "var(--long)" : "var(--short)",
        }}
      />
    ))}
  </div>
);

// 盘口区：上 3 行卖(红)+下 3 行买(绿)细条，宽度递变示意深度。
const BOOK_ASKS = [70, 92, 55] as const;
const BOOK_BIDS = [88, 60, 78] as const;
/** 盘口区：红卖/绿买细条堆叠。 */
const BOOK_MINI = (
  <div
    className="bg-muted flex h-full shrink-0 flex-col justify-center gap-0.5 rounded-xs px-0.5 py-1"
    style={{ width: "18%" }}
  >
    {BOOK_ASKS.map((w, i) => (
      <span
        key={`a${i}`}
        className="h-0.5 self-end rounded-xs"
        style={{ width: `${w}%`, background: "var(--short)", opacity: 0.7 }}
      />
    ))}
    {BOOK_BIDS.map((w, i) => (
      <span
        key={`b${i}`}
        className="h-0.5 self-end rounded-xs"
        style={{ width: `${w}%`, background: "var(--long)", opacity: 0.7 }}
      />
    ))}
  </div>
);

/** 下单区：绿买块(上) + 红卖块(下)，还原 Open Long / Open Short。 */
const FORM_MINI = (
  <div className="bg-muted flex h-full w-1/5 shrink-0 flex-col gap-0.5 rounded-xs px-0.5 py-1">
    <div className="flex-1 rounded-xs" style={{ background: "var(--long)", opacity: 0.6 }} />
    <div className="flex-1 rounded-xs" style={{ background: "var(--short)", opacity: 0.6 }} />
  </div>
);

const selectLayoutSide = (side: LayoutSide) =>
  tradeSettingsStore.getState().set("layoutSide", side);

interface LayoutPreviewOptionProps {
  readonly side: LayoutSide;
  readonly active: boolean;
  readonly label: ReactNode;
  readonly onSelect: (side: LayoutSide) => void;
}

function LayoutPreviewOption({
  side,
  active,
  label,
  onSelect,
}: LayoutPreviewOptionProps): JSX.Element {
  // 右侧：图表|盘口|下单区；左侧镜像：下单区|盘口|图表。
  return (
    <button
      type="button"
      onClick={() => onSelect(side)}
      aria-pressed={active}
      className={cn(
        "flex cursor-pointer flex-col gap-2.5 rounded-lg border p-2.5 transition-colors",
        active ? "border-primary bg-accent" : "border-border hover:border-ring",
      )}
    >
      {/* 迷你页面底（稿 background 井）：三块各自 muted 底，块间 3px */}
      <div className="bg-background flex h-15 w-full gap-0.75 rounded-sm p-1">
        {side === "right" ? (
          <>
            {CHART_MINI}
            {BOOK_MINI}
            {FORM_MINI}
          </>
        ) : (
          <>
            {FORM_MINI}
            {BOOK_MINI}
            {CHART_MINI}
          </>
        )}
      </div>
      <span className="flex items-center justify-between gap-1.5">
        <span
          className={cn(
            "text-xs leading-4 font-medium",
            active ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {label}
        </span>
        {active && <Check aria-hidden className="text-foreground size-3.5" strokeWidth={2.5} />}
      </span>
    </button>
  );
}

export function LayoutSideField(): JSX.Element {
  // reactive 读走 use* 命名 hook（React Compiler 才认得是 hook）；写走非响应 getState（事件里正确）。
  const layoutSide = useLayoutSide();

  return (
    <SettingsSection title={<Trans>Order form position</Trans>}>
      <div className="grid grid-cols-2 gap-2">
        <LayoutPreviewOption
          side="right"
          active={layoutSide === "right"}
          label={<Trans>Right side</Trans>}
          onSelect={selectLayoutSide}
        />
        <LayoutPreviewOption
          side="left"
          active={layoutSide === "left"}
          label={<Trans>Left side</Trans>}
          onSelect={selectLayoutSide}
        />
      </div>
    </SettingsSection>
  );
}
