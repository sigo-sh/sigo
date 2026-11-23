/**
 * toast 与 modal 的交互契约（SIGLA-1072）。
 *
 * `<Toaster />` 挂在 App 根、portal 在所有弹窗之外。modal 打开时 Radix DismissableLayer 做两件事：
 * 1. 给 `body` 挂 `pointer-events: none`——toaster 继承后点不到，由 `sonner.tsx` 显式恢复 `auto`；
 * 2. 把落在弹窗外的 pointerdown / focus 判为 outside 并关闭弹窗——点 toast 不该算，由本文件拦。
 *
 * 两件缺一不可：只恢复指针事件，点 toast 关闭键会顺带关掉弹窗（ADR-0032 要求拒单后弹窗保留）。
 */

/** sonner toaster 根的选择器（sonner 渲染的 `<section>/<ol>` 都带此属性） */
export const TOASTER_SELECTOR = "[data-sonner-toaster]";

interface OutsideEvent {
  target: EventTarget | null;
  preventDefault: () => void;
}

/**
 * 包一层 `onInteractOutside`：事件目标落在 toaster 内时 `preventDefault`，不当作点弹窗外部；
 * 其余情况原样交给调用方 handler。
 */
export function keepOpenOnToastInteraction<E extends OutsideEvent>(
  handler?: (event: E) => void,
): (event: E) => void {
  return (event) => {
    handler?.(event);
    if (event.target instanceof Element && event.target.closest(TOASTER_SELECTOR) !== null) {
      event.preventDefault();
    }
  };
}
