/**
 * `BuySellToggle` —— 买入/卖出方向预选器，带滑动 pill 动画（spring 弹簧曲线）。
 *
 * 调用方负责 i18n 文案（通过 buyLabel/sellLabel 传入），组件不含 catalog。
 * 动画原理：单个 pill 常驻 DOM，`animate.x` 在两个 50% 格之间平移（避免 layoutId 依赖 domMax）。
 * `x: "100%"` = 平移一个 pill 宽度（calc(50%-inset)），恰好跨到另一半。
 * `size="sm"`：行内紧凑档（outcome 表单与订单类型同行，jojo 稿 09-29：内距 / pill 缩进 2px）。
 */
import type { JSX, ReactNode } from "react";

import { cn } from "@sigla/uikit/lib/utils";
import { m, motionSpring } from "@sigla/uikit/motion";

export interface BuySellToggleProps {
  readonly side: "buy" | "sell";
  readonly onSideChange: (side: "buy" | "sell") => void;
  readonly buyLabel?: ReactNode;
  readonly sellLabel?: ReactNode;
  readonly size?: "default" | "sm";
  readonly className?: string;
}

const SIZE_CLASS = {
  default: { root: "p-1", pill: "top-1 bottom-1 left-1 w-[calc(50%-4px)]", item: "py-1" },
  sm: { root: "p-0.5", pill: "top-0.5 bottom-0.5 left-0.5 w-[calc(50%-2px)]", item: "py-0.5" },
} as const;

export function BuySellToggle({
  side,
  onSideChange,
  buyLabel = "Buy",
  sellLabel = "Sell",
  size = "default",
  className,
}: BuySellToggleProps): JSX.Element {
  const sizeClass = SIZE_CLASS[size];
  return (
    <div
      className={cn("bg-fill rounded-container relative flex w-full", sizeClass.root, className)}
    >
      <m.div
        className={cn(
          "rounded-control absolute",
          sizeClass.pill,
          side === "buy" ? "bg-long" : "bg-short",
        )}
        initial={false}
        animate={{ x: side === "sell" ? "100%" : 0 }}
        transition={{ type: "spring", ...motionSpring.snappy }}
      />
      {(["buy", "sell"] as const).map((s) => (
        // eslint-disable-next-line no-restricted-syntax -- pill 动画复合组件内部结构单元，需要 flex-1/h-auto 无 variant 背景；uikit Button 的 h-*/rounded-*/hover:bg-* 样式与动画布局冲突，此处非独立操作按钮
        <button
          key={s}
          type="button"
          aria-pressed={s === side}
          data-side={s}
          onClick={() => {
            onSideChange(s);
          }}
          className={cn("relative z-10 flex-1", sizeClass.item)}
        >
          <span
            className={cn(
              // 激活态靠 pill 底色区分；选中腿压在实心涨跌 pill 上 → 走 on-fill（SIGLA-1572）。字重 400 照 jojo 稿（Trade.dc.html:461-462）
              "text-label font-normal",
              s === side ? "text-on-fill" : "text-foreground/60",
            )}
          >
            {s === "buy" ? buyLabel : sellLabel}
          </span>
        </button>
      ))}
    </div>
  );
}
