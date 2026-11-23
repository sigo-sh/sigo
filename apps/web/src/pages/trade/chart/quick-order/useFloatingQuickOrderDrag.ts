import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import type { QuickOrderFloatingPosition } from "@sigla/trade-settings";

const EDGE_MARGIN = 8;
const FALLBACK_WIDTH = 318;
const FALLBACK_HEIGHT = 46;
// 与 FloatingQuickOrder 的 `min-[1024px]:flex` 同口径：更窄时浮窗不渲染，量不到尺寸也无需夹取。
const FLOATING_MIN_VIEWPORT_WIDTH = 1024;

interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * 把浮窗位置（图表容器相对坐标）夹进容器矩形：右下留 `EDGE_MARGIN`，左上不越过 `insets`
 * （TradingView 画线栏右沿 / 顶栏下沿）。容器比浮窗还窄 / 矮时贴左 / 贴顶，溢出部分不处理。
 */
export function clampFloatingPosition(
  position: QuickOrderFloatingPosition,
  container: Size,
  floating: Size,
  insets: { readonly top: number; readonly left: number },
): QuickOrderFloatingPosition {
  return {
    x: Math.max(insets.left, Math.min(position.x, container.width - floating.width - EDGE_MARGIN)),
    y: Math.max(insets.top, Math.min(position.y, container.height - floating.height - EDGE_MARGIN)),
  };
}

function clampToContainer(
  position: QuickOrderFloatingPosition,
  container: HTMLElement,
  floating: HTMLElement | null,
  insets: { readonly top: number; readonly left: number },
): QuickOrderFloatingPosition {
  const rect = floating?.getBoundingClientRect();
  return clampFloatingPosition(
    position,
    { width: container.clientWidth, height: container.clientHeight },
    { width: rect?.width ?? FALLBACK_WIDTH, height: rect?.height ?? FALLBACK_HEIGHT },
    insets,
  );
}

interface DragStart {
  readonly pointerId: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly position: QuickOrderFloatingPosition;
}

export function useFloatingQuickOrderDrag(
  initialPosition: QuickOrderFloatingPosition,
  onPositionChange: (position: QuickOrderFloatingPosition) => void,
  container: HTMLElement,
  insets: { readonly top: number; readonly left: number },
) {
  const { top, left } = insets;
  const floatingRef = useRef<HTMLDivElement | null>(null);
  const stopListeningRef = useRef<(() => void) | null>(null);
  const positionRef = useRef(initialPosition);
  const [position, setPosition] = useState(initialPosition);
  const [isDragging, setIsDragging] = useState(false);

  const applyPosition = (next: QuickOrderFloatingPosition): void => {
    const clamped = clampToContainer(next, container, floatingRef.current, insets);
    positionRef.current = clamped;
    if (floatingRef.current) {
      floatingRef.current.style.transform = `translate3d(${clamped.x}px, ${clamped.y}px, 0)`;
    }
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    stopListeningRef.current?.();

    const handle = event.currentTarget;
    const start: DragStart = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      position: positionRef.current,
    };
    handle.setPointerCapture?.(start.pointerId);
    setIsDragging(true);

    const stopListening = (updateDragging = true): void => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      if (handle.hasPointerCapture?.(start.pointerId) ?? true) {
        handle.releasePointerCapture?.(start.pointerId);
      }
      stopListeningRef.current = null;
      if (updateDragging) setIsDragging(false);
    };

    const onPointerMove = (pointerEvent: PointerEvent): void => {
      if (pointerEvent.pointerId !== start.pointerId) return;
      applyPosition({
        x: start.position.x + pointerEvent.clientX - start.clientX,
        y: start.position.y + pointerEvent.clientY - start.clientY,
      });
    };

    const onPointerUp = (pointerEvent: PointerEvent): void => {
      if (pointerEvent.pointerId !== start.pointerId) return;
      stopListening();
      setPosition(positionRef.current);
      onPositionChange(positionRef.current);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    stopListeningRef.current = () => {
      stopListening(false);
    };
  };

  useEffect(
    () => () => {
      stopListeningRef.current?.();
    },
    [],
  );

  useEffect(() => {
    // 观察图表容器而非 window：切换 Order form position、拖动面板宽度、窗口缩放都会改它的尺寸。
    const reclamp = () => {
      if (window.innerWidth < FLOATING_MIN_VIEWPORT_WIDTH) return;
      // 切到 Funding tab 时图表 pane `hidden`，容器量出 0×0；此时夹取会把用户位置压成左上角并回写。
      if (container.clientWidth === 0 || container.clientHeight === 0) return;
      const clamped = clampToContainer(positionRef.current, container, floatingRef.current, {
        top,
        left,
      });
      if (clamped.x === positionRef.current.x && clamped.y === positionRef.current.y) return;
      positionRef.current = clamped;
      setPosition(clamped);
      onPositionChange(clamped);
    };
    reclamp();
    const observer = new ResizeObserver(reclamp);
    observer.observe(container);
    return () => {
      observer.disconnect();
    };
  }, [container, onPositionChange, top, left]);

  return {
    floatingRef,
    position,
    isDragging,
    dragHandleProps: { onPointerDown },
  };
}
