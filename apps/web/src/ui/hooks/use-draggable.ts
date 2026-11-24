import { useCallback, useRef } from "react";

const INTERACTIVE_SELECTOR = [
  "button",
  "input",
  "textarea",
  "select",
  "a[href]",
  "label",
  "[role='button']",
  "[role='checkbox']",
  "[role='switch']",
  "[role='radio']",
  "[role='tab']",
  "[role='menuitem']",
  "[role='option']",
  "[role='slider']",
  "[role='spinbutton']",
  "[role='textbox']",
  "[contenteditable='true']",
  "[data-no-drag]",
].join(",");

/**
 * 让浮层内容可拖拽：把手取 `data-slot="dialog-header"` 或 `[data-drag-trigger]`，
 * 限制在父容器（flex wrapper）内，并把位置写成 `transform`。
 *
 * 绑定放在 callback ref 里：浮层 content 常在 portal 中延迟挂载，`useEffect` 跑的时候
 * 元素还不存在，必须等 ref 回调拿到节点。callback ref 需要稳定引用，否则每帧重挂事件。
 */
export function useDraggable(enabled: boolean) {
  const offsetRef = useRef({ x: 0, y: 0 });
  const cleanupRef = useRef<(() => void) | null>(null);

  const contentRef = useCallback(
    (content: HTMLDivElement | null) => {
      cleanupRef.current?.();
      cleanupRef.current = null;

      if (!enabled || !content) return;

      const handle =
        content.querySelector<HTMLElement>('[data-slot="dialog-header"]') ??
        content.querySelector<HTMLElement>("[data-drag-trigger]");
      if (!handle) return;

      offsetRef.current = { x: 0, y: 0 };

      const onPointerDown = (e: PointerEvent) => {
        if (e.button !== 0) return;
        // 命中交互元素：放行原生事件，不开启拖拽（避免吞掉 checkbox / button / input 的 click）
        const target = e.target as Element | null;
        if (target?.closest(INTERACTIVE_SELECTOR)) {
          return;
        }
        e.preventDefault();

        const startX = e.clientX;
        const startY = e.clientY;
        const { x: startOffsetX, y: startOffsetY } = offsetRef.current;

        content.style.transition = "none";
        handle.setPointerCapture(e.pointerId);

        const onPointerMove = (ev: PointerEvent) => {
          let newX = startOffsetX + ev.clientX - startX;
          let newY = startOffsetY + ev.clientY - startY;

          // 限制在父容器内。按 content 未位移时的布局位置（offsetLeft/Top 不含 transform）
          // 算边界，居中与顶部锚定两种排布都成立。
          const parent = content.parentElement;
          if (parent) {
            const minX = Math.min(0, -content.offsetLeft);
            const maxX = Math.max(0, parent.clientWidth - content.offsetWidth - content.offsetLeft);
            const minY = Math.min(0, -content.offsetTop);
            const maxY = Math.max(
              0,
              parent.clientHeight - content.offsetHeight - content.offsetTop,
            );
            newX = Math.max(minX, Math.min(maxX, newX));
            newY = Math.max(minY, Math.min(maxY, newY));
          }

          offsetRef.current = { x: newX, y: newY };
          content.style.transform = `translate(${newX}px, ${newY}px)`;
        };

        const onPointerUp = () => {
          content.style.transition = "";
          handle.removeEventListener("pointermove", onPointerMove);
          handle.removeEventListener("pointerup", onPointerUp);
        };

        handle.addEventListener("pointermove", onPointerMove);
        handle.addEventListener("pointerup", onPointerUp);
      };

      handle.addEventListener("pointerdown", onPointerDown);
      cleanupRef.current = () => {
        handle.removeEventListener("pointerdown", onPointerDown);
      };
    },
    [enabled],
  );

  return { contentRef };
}
