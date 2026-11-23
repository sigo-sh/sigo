/**
 * HoldButton —— 长按确认按钮（防误触提交）：按住期间填充层 0→100% 推进，满时长由外部计时器触发提交。
 *
 * 本组件只管 DOM 交互与视觉：指针主键按下 / 键盘 Space·Enter 按下 → `onHoldStart`；
 * 松手 / 指针离开 / 取消 / 失焦 / 键抬起 → `onHoldEnd`。计时状态机（满时长恰好一次、
 * 松手复位）由调用方注入（如 `@sigla/trade-settings` 的 `useHoldToConfirm`），两壳共用一份口径。
 * 无 click 语义：单击不会提交。
 */
import * as React from "react";

import { cn } from "@sigla/uikit/lib/utils";

import { Button } from "./button";

const HOLD_KEYS = new Set([" ", "Enter"]);

type HoldButtonProps = Omit<
  React.ComponentProps<typeof Button>,
  "onClick" | "onPointerDown" | "onPointerUp" | "onPointerLeave" | "onPointerCancel" | "asChild"
> & {
  /** 0 → 1 的长按进度。 */
  readonly progress: number;
  readonly onHoldStart: () => void;
  readonly onHoldEnd: () => void;
};

function HoldButton({
  progress,
  onHoldStart,
  onHoldEnd,
  className,
  children,
  onKeyDown,
  onKeyUp,
  onBlur,
  ...props
}: HoldButtonProps): React.JSX.Element {
  return (
    <Button
      type="button"
      data-progress={progress}
      className={cn("relative touch-none overflow-hidden select-none", className)}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        // 触屏 pointerdown 会隐式 capture 到按钮，手指滑出也收不到 pointerleave——放掉才能「离开即取消」。
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        onHoldStart();
      }}
      onPointerUp={onHoldEnd}
      onPointerLeave={onHoldEnd}
      onPointerCancel={onHoldEnd}
      // 触屏长按会弹系统菜单，打断按住手势。
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (!HOLD_KEYS.has(event.key)) return;
        // 阻止原生 button 的键盘 click / 页面滚动；auto-repeat 由计时器自身去重。
        event.preventDefault();
        onHoldStart();
      }}
      onKeyUp={(event) => {
        onKeyUp?.(event);
        if (!HOLD_KEYS.has(event.key)) return;
        event.preventDefault();
        onHoldEnd();
      }}
      onBlur={(event) => {
        onBlur?.(event);
        onHoldEnd();
      }}
      {...props}
    >
      <span
        aria-hidden="true"
        data-slot="hold-button-progress"
        className="pointer-events-none absolute inset-0 origin-left bg-current/20"
        style={{ transform: `scaleX(${progress})` }}
      />
      <span className="relative inline-flex items-center gap-[inherit]">{children}</span>
    </Button>
  );
}

export { HoldButton };
export type { HoldButtonProps };
