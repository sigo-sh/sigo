import { useEffect, useRef, useState } from "react";

interface UseResizableWidthOptions {
  /** 默认宽度（支持数字或百分比字符串，如 300 或 "30%"） */
  defaultWidth: number | string;
  /** 最小宽度（像素） */
  minWidth?: number;
  /** 最大宽度（像素） */
  maxWidth?: number;
  /** 已记忆的宽度（`300px` / `30%`）；`null` / 缺省 = 用 `defaultWidth`。记忆归调用方持有。 */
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
 * 可调整宽度的拖拽 Hook。
 *
 * 宽度记忆归调用方：`value` 是已记忆值，拖拽松手时通过 `onValueCommit` 回写；
 * 拖动过程只改本地 pending，松手后回到受控值。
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

  // 当前显示的宽度（拖拽时用像素，非拖拽时用存储的值）
  const [dragWidth, setDragWidth] = useState<number | null>(null);

  const width = (() => {
    if (dragWidth !== null) {
      return `${dragWidth}px`;
    }

    // 非拖拽状态，使用 clamp 确保 min/max 限制生效
    const valueStr = String(widthValue);
    if (valueStr.endsWith("%")) {
      return `clamp(${minWidth}px, ${valueStr}, ${maxWidth}px)`;
    }
    return valueStr;
  })();

  // 处理拖拽状态变化
  useEffect(() => {
    document.body.style.cursor = isDragging ? "col-resize" : "default";
  }, [isDragging]);

  // 处理鼠标移动和释放事件
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDragging || !containerRef.current) return;

      const parentWidth = containerRef.current.parentElement?.clientWidth || 0;
      if (!parentWidth) return;

      // reverse 为 false 时：拖拽手柄在左侧，向左拖拽宽度增加；reverse 为 true 时相反。
      const deltaX = reverse ? e.clientX - dragStartX : dragStartX - e.clientX;
      const newPixelWidth = Math.max(minWidth, Math.min(maxWidth, dragStartWidth + deltaX));

      // 拖拽时临时显示像素值
      setDragWidth(newPixelWidth);

      // 计算新宽度应该存储的格式
      let valueToStore: string;
      if (newPixelWidth <= minWidth) {
        valueToStore = `${minWidth}px`;
      } else if (newPixelWidth >= maxWidth) {
        valueToStore = `${maxWidth}px`;
      } else {
        const percentage = (newPixelWidth / parentWidth) * 100;
        valueToStore = `${percentage.toFixed(2)}%`;
      }

      setPendingValue(valueToStore);
    };

    const handleMouseUp = () => {
      setIsDragging(false);
      setDragWidth(null);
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
    onValueCommit,
    pendingValue,
  ]);

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
    setDragStartX(e.clientX);
    setDragStartWidth(containerRef.current?.clientWidth || 0);
  };

  return {
    width,
    isDragging,
    containerRef,
    handleMouseDown,
  };
};
