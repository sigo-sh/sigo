import { useCallback, useEffect, useRef, useState } from "react";

interface UseResizableWidthOptions {
  /** 默认宽度（支持数字或百分比字符串，如 300 或 "30%"） */
  defaultWidth: number | string;
  /** 最小宽度（像素） */
  minWidth?: number;
  /** 最大宽度（像素） */
  maxWidth?: number;
  /** 已记忆的宽度（`300px` / `30%`）；`null` / 缺省 = 用 `defaultWidth`。记忆归调用方持有，外部改回 `null` 即复位。 */
  value?: string | null;
  /** 拖拽松手时回写新宽度，调用方据此持久化 */
  onValueCommit?: (value: string) => void;
  /** 是否反向拖拽（当拖拽手柄在右侧时为 true，在左侧时为 false）默认为 false */
  reverse?: boolean;
}

interface UseResizableWidthReturn {
  /** 当前容器宽度（带单位的字符串，如 "30%" 或 "300px"） */
  width: string;
  /** 是否正在拖拽 */
  isDragging: boolean;
  /** 容器引用 */
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** 拖拽手柄的 onMouseDown 事件处理器 */
  handleMouseDown: (e: React.MouseEvent) => void;
}

/**
 * 可调整宽度的拖拽 Hook
 *
 * @example
 * ```tsx
 * const { width, isDragging, containerRef, handleMouseDown } = useResizableWidth({
 *   defaultWidth: "30%",
 *   minWidth: 300,
 *   maxWidth: 500,
 *   value: savedWidth,
 *   onValueCommit: setSavedWidth,
 * });
 *
 * return (
 *   <div ref={containerRef} style={{ width: `${width}px` }}>
 *     <div onMouseDown={handleMouseDown}>拖拽手柄</div>
 *     内容...
 *   </div>
 * );
 * ```
 */
export const useResizableWidth = (options: UseResizableWidthOptions): UseResizableWidthReturn => {
  const {
    defaultWidth,
    minWidth = 250,
    maxWidth = 600,
    value,
    onValueCommit,
    reverse = false,
  } = options;

  const [isDragging, setIsDragging] = useState(false);
  const [dragStartX, setDragStartX] = useState(0);
  const [dragStartWidth, setDragStartWidth] = useState(0);
  // 拖拽中尚未提交的宽度；松手交给 `onValueCommit` 后清空，回到受控 `value`。
  const [pendingValue, setPendingValue] = useState<string | null>(null);
  const widthValue = pendingValue ?? value ?? defaultWidth;
  const containerRef = useRef<HTMLDivElement>(null);

  // 计算实际像素宽度
  const getPixelWidth = useCallback(
    (value: string | number, parentWidth: number): number => {
      if (typeof value === "string") {
        if (value.endsWith("%")) {
          // 百分比格式
          const percentage = parseFloat(value) / 100;
          return Math.max(minWidth, Math.min(maxWidth, parentWidth * percentage));
        } else if (value.endsWith("px")) {
          // 像素格式
          return Math.max(minWidth, Math.min(maxWidth, parseFloat(value)));
        }
      }
      return Math.max(minWidth, Math.min(maxWidth, Number(value)));
    },
    [minWidth, maxWidth],
  );

  // 获取父容器宽度
  const getParentWidth = useCallback((): number => {
    return containerRef.current?.parentElement?.clientWidth || 0;
  }, []);

  // 当前显示的宽度（拖拽时用像素，非拖拽时用存储的值）
  const [dragWidth, setDragWidth] = useState<number | null>(null);

  // 获取最终要显示的宽度字符串
  const width = (() => {
    if (dragWidth !== null) {
      return `${dragWidth}px`;
    }

    // 非拖拽状态，使用 clamp 确保 min/max 限制生效
    const valueStr = String(widthValue);
    if (valueStr.endsWith("%")) {
      // 百分比格式，使用 clamp 保证在 min/max 范围内
      return `clamp(${minWidth}px, ${valueStr}, ${maxWidth}px)`;
    }
    // 像素格式，直接返回
    return valueStr;
  })();

  // 处理拖拽状态变化
  useEffect(() => {
    if (isDragging) {
      document.body.style.cursor = "col-resize";
    } else {
      document.body.style.cursor = "default";
    }
  }, [isDragging]);

  // 处理鼠标移动和释放事件
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDragging || !containerRef.current) return;

      const parentWidth = getParentWidth();
      if (!parentWidth) return;

      // reverse 为 false 时：拖拽手柄在左侧，向左拖拽宽度增加（form 在右侧）
      // reverse 为 true 时：拖拽手柄在右侧，向右拖拽宽度增加（form 在左侧）
      const deltaX = reverse ? e.clientX - dragStartX : dragStartX - e.clientX;
      const newPixelWidth = Math.max(minWidth, Math.min(maxWidth, dragStartWidth + deltaX));

      // 拖拽时临时显示像素值
      setDragWidth(newPixelWidth);

      // 计算新宽度应该存储的格式
      let valueToStore: string;
      if (newPixelWidth <= minWidth) {
        // 达到最小宽度，存储像素值
        valueToStore = `${minWidth}px`;
      } else if (newPixelWidth >= maxWidth) {
        // 达到最大宽度，存储像素值
        valueToStore = `${maxWidth}px`;
      } else {
        // 在范围内，存储百分比
        const percentage = (newPixelWidth / parentWidth) * 100;
        valueToStore = `${percentage.toFixed(2)}%`;
      }

      setPendingValue(valueToStore);
    };

    const handleMouseUp = () => {
      setIsDragging(false);
      setDragWidth(null); // 清除拖拽时的临时宽度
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
    dragStartX,
    dragStartWidth,
    minWidth,
    maxWidth,
    reverse,
    getParentWidth,
    onValueCommit,
    pendingValue,
  ]);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
    setDragStartX(e.clientX);
    setDragStartWidth(containerRef.current?.clientWidth || 0);
  }, []);

  return {
    width,
    isDragging,
    containerRef,
    handleMouseDown,
  };
};
