/**
 * MarketSelector 快捷键体系（唯一一处）：
 * - 全局 ⌘K / Ctrl+K：在交易页任意位置打开 / 关闭选择器，打开即聚焦搜索（{@link useSymbolSelectorHotkey}）；
 * - 打开后：左右切 tab、上下选行、Enter 选中、Esc 关闭、⌘S / Ctrl+S 收藏（{@link useSymbolKeyboardNav}）。
 * 底部提示条（SymbolShortcutsFooter）的键位文案须与这里的判定保持一致。
 */
import { useEffect, useState } from "react";

/** ⌘K / Ctrl+K：用 `code` 兜底非拉丁键盘布局。 */
export function isSelectorToggleHotkey(event: KeyboardEvent): boolean {
  const isK = event.key.toLowerCase() === "k" || event.code === "KeyK";
  return (event.metaKey || event.ctrlKey) && isK;
}

/** ⌘S / Ctrl+S：收藏当前行。 */
export function isSelectorFavoriteHotkey(event: KeyboardEvent): boolean {
  return event.key.toLowerCase() === "s" && (event.metaKey || event.ctrlKey) && !event.altKey;
}

/** 全局 ⌘K / Ctrl+K 切换选择器开合。只在交易页挂载（触发器随交易页渲染）。 */
export function useSymbolSelectorHotkey(onToggle: () => void): void {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!isSelectorToggleHotkey(event)) return;
      event.preventDefault();
      onToggle();
    };
    document.addEventListener("keydown", handler);
    return () => {
      document.removeEventListener("keydown", handler);
    };
  }, [onToggle]);
}

export interface UseSymbolKeyboardNavOptions {
  readonly open: boolean;
  /**
   * 当前视图行数。选中态按 index 记：收藏不置顶（spec §5），行情 tick 重排时高亮停在原位，
   * 不追着某一行跳（否则会拖着虚拟列表滚动）。
   */
  readonly rowCount: number;
  /** `null` = 当前不能切 tab（全局搜索态没有 tab 栏）：左右键交还给搜索框移动光标。 */
  readonly onMoveTab: ((offset: -1 | 1) => void) | null;
  readonly onSelectIndex: (index: number) => void;
  readonly onToggleFavoriteIndex: (index: number) => void;
  readonly onClose: () => void;
}

export interface UseSymbolKeyboardNavResult {
  readonly activeIndex: number;
  readonly setActiveIndex: (i: number) => void;
}

export function useSymbolKeyboardNav({
  open,
  rowCount,
  onMoveTab,
  onSelectIndex,
  onToggleFavoriteIndex,
  onClose,
}: UseSymbolKeyboardNavOptions): UseSymbolKeyboardNavResult {
  const [storedIndex, setStoredIndex] = useState(0);
  const [prevOpen, setPrevOpen] = useState(open);
  const activeIndex = Math.min(storedIndex, Math.max(0, rowCount - 1));

  // 渲染期派生调整（替代 useEffect 里 setState）：重新打开回到首行；行数缩小时夹回界内。
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) setStoredIndex(0);
  } else if (storedIndex !== activeIndex) {
    setStoredIndex(activeIndex);
  }

  const setActiveIndex = (index: number) => {
    setStoredIndex(index);
  };

  useEffect(() => {
    if (!open) return;

    const handleKey = (e: KeyboardEvent) => {
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && onMoveTab !== null) {
        e.preventDefault();
        document.body.style.cursor = "none";
        setStoredIndex(0);
        onMoveTab(e.key === "ArrowLeft" ? -1 : 1);
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        document.body.style.cursor = "none";
        setStoredIndex(rowCount === 0 ? 0 : Math.min(rowCount - 1, activeIndex + 1));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        document.body.style.cursor = "none";
        setStoredIndex(Math.max(0, activeIndex - 1));
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        if (rowCount > 0) onSelectIndex(activeIndex);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (isSelectorFavoriteHotkey(e)) {
        e.preventDefault();
        if (rowCount > 0) onToggleFavoriteIndex(activeIndex);
      }
    };

    const restorePointer = () => {
      document.body.style.cursor = "";
    };

    document.addEventListener("keydown", handleKey);
    document.addEventListener("mousemove", restorePointer);
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.removeEventListener("mousemove", restorePointer);
      restorePointer();
    };
  }, [open, rowCount, activeIndex, onMoveTab, onSelectIndex, onToggleFavoriteIndex, onClose]);

  return { activeIndex, setActiveIndex };
}
