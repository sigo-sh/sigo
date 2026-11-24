/**
 * toast 与 modal 的交互契约。
 *
 * `<Toaster />` 挂在应用根、位于所有弹窗 portal 之外。modal 打开时 Radix DismissableLayer：
 * 1. 给 `body` 挂 `pointer-events: none`，toaster 继承后点不到；由 `sonner.tsx` 显式恢复 `auto`；
 * 2. 把落在弹窗外的 pointerdown / focus 判为 outside 并关闭弹窗；点 toast 不该算，
 *    由本文件拦下。
 *
 * 两件缺一不可：只恢复指针事件，点 toast 关闭键仍会顺带关掉弹窗。
 */

/** sonner toaster 根的选择器（sonner 渲染的 `<section>` / `<ol>` 都带此属性）。 */
export const TOASTER_SELECTOR = "[data-sonner-toaster]";

interface OutsideEvent {
  target: EventTarget | null;
  preventDefault: () => void;
}

/**
 * 包一层 `onInteractOutside`：目标落在 toaster 内时 `preventDefault`，其余原样交给调用方。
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
