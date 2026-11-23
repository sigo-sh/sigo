import { useCallback, useEffect, useRef, useState } from "react";

interface UseResizableHeightOptions {
  /** 默认高度（支持数字或百分比字符串，如 400 或 "60%"） */
  defaultHeight: number | string;
  /** 最小高度 */
  minHeight?: number;
  /** 最大高度 */
  maxHeight?: number;
  /** 已记忆的高度（`741px` / `60%`）；`null` / 缺省 = 用 `defaultHeight`。记忆归调用方持有，外部改回 `null` 即复位。 */
  value?: string | null;
  /** 拖拽松手时回写新高度，调用方据此持久化 */
  onValueCommit?: (value: string) => void;
  /** 是否按百分比存储（窗口缩放时自适应） */
  usePercentage?: boolean;
}

interface UseResizableHeightReturn {
  /** 当前容器高度 */
  height: string;
  /** 是否正在拖拽 */
  isDragging: boolean;
  /** 容器引用 */
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** 拖拽手柄的 onMouseDown 事件处理器 */
  handleMouseDown: (e: React.MouseEvent) => void;
}

function normalizeHeight(value: string | number, minHeight: number, maxHeight: number): string {
  if (typeof value === "number") {
    const clamped = Math.max(minHeight, Math.min(maxHeight, value));
    return `${clamped}px`;
  }

  const trimmedValue = value.trim();
  if (trimmedValue.startsWith("calc(") || trimmedValue.startsWith("clamp(")) {
    return trimmedValue;
  }

  if (trimmedValue.endsWith("%")) {
    return value;
  }

  const parsed = Number.parseFloat(trimmedValue);
  if (!Number.isNaN(parsed)) {
    const clamped = Math.max(minHeight, Math.min(maxHeight, parsed));
    return `${clamped}px`;
  }

  return `${minHeight}px`;
}

/**
 * 可调整高度的拖拽 Hook
 *
 * @example
 * ```tsx
 * const { height, isDragging, containerRef, handleMouseDown } = useResizableHeight({
 *   defaultHeight: "60%",
 *   minHeight: 250,
 *   maxHeight: 800,
 *   value: savedHeight,
 *   onValueCommit: setSavedHeight,
 *   usePercentage: true,
 * });
 *
 * return (
 *   <div ref={containerRef} style={{ height }}>
 *     <div onMouseDown={handleMouseDown}>拖拽手柄</div>
 *     内容...
 *   </div>
 * );
 * ```
 */
export const useResizableHeight = (
  options: UseResizableHeightOptions,
): UseResizableHeightReturn => {
  const {
    defaultHeight,
    minHeight = 250,
    maxHeight = 800,
    value,
    onValueCommit,
    usePercentage = false,
  } = options;

  const [isDragging, setIsDragging] = useState(false);
  const [dragStartY, setDragStartY] = useState(0);
  const [dragStartHeight, setDragStartHeight] = useState(0);
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  // 拖拽中尚未提交的高度；松手交给 `onValueCommit` 后清空，回到受控 `value`。
  const [pendingValue, setPendingValue] = useState<string | null>(null);
  const heightValue = pendingValue ?? normalizeHeight(value ?? defaultHeight, minHeight, maxHeight);
  const containerRef = useRef<HTMLDivElement>(null);

  const getParentHeight = useCallback((): number => {
    return containerRef.current?.parentElement?.clientHeight || 0;
  }, []);

  const height = (() => {
    if (dragHeight !== null) {
      return `${dragHeight}px`;
    }

    const trimmedValue = heightValue.trim();
    if (trimmedValue.startsWith("clamp(")) {
      return trimmedValue;
    }

    if (trimmedValue.startsWith("calc(")) {
      return `clamp(${minHeight}px, ${trimmedValue}, ${maxHeight}px)`;
    }

    if (trimmedValue.endsWith("%")) {
      return `clamp(${minHeight}px, ${trimmedValue}, ${maxHeight}px)`;
    }

    return trimmedValue;
  })();

  // 处理拖拽状态变化
  useEffect(() => {
    document.body.style.cursor = isDragging ? "row-resize" : "default";
  }, [isDragging]);

  // 处理鼠标移动和释放事件
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDragging || !containerRef.current) return;

      // 往下拖拽（e.clientY 增大）时，高度增加
      const deltaY = e.clientY - dragStartY;
      const newHeight = Math.max(minHeight, Math.min(maxHeight, dragStartHeight + deltaY));
      setDragHeight(newHeight);

      if (usePercentage) {
        const parentHeight = getParentHeight();
        if (parentHeight) {
          const percentage = (newHeight / parentHeight) * 100;
          setPendingValue(`${percentage.toFixed(2)}%`);
        } else {
          setPendingValue(`${newHeight}px`);
        }
      } else {
        setPendingValue(`${newHeight}px`);
      }
    };

    const handleMouseUp = () => {
      setIsDragging(false);
      setDragHeight(null);
      if (pendingValue !== null) {
        onValueCommit?.(pendingValue);
      }
      setPendingValue(null);
      // 恢复 iframe 的指针事件
      document.querySelectorAll("iframe").forEach((iframe) => {
        iframe.style.pointerEvents = "auto";
      });
    };

    if (isDragging) {
      // 禁用 iframe 的指针事件，避免干扰拖拽
      document.querySelectorAll("iframe").forEach((iframe) => {
        iframe.style.pointerEvents = "none";
      });
      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
    }

    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
      // 清理时恢复 iframe 的指针事件
      document.querySelectorAll("iframe").forEach((iframe) => {
        iframe.style.pointerEvents = "auto";
      });
    };
  }, [
    isDragging,
    dragStartY,
    dragStartHeight,
    minHeight,
    maxHeight,
    usePercentage,
    getParentHeight,
    onValueCommit,
    pendingValue,
  ]);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const startHeight = containerRef.current?.clientHeight || 0;
    setIsDragging(true);
    setDragStartY(e.clientY);
    setDragStartHeight(startHeight);
    // 先钉在当前渲染高度，避免从 defaultHeight 跳变（flex-1 默认态尤其明显）。
    setDragHeight(startHeight);
  }, []);

  return {
    height,
    isDragging,
    containerRef,
    handleMouseDown,
  };
};
