import { useRef } from "react";

// 弹窗关掉后的焦点去向。Radix 的模态 Dialog 关闭时把焦点还给 DialogTrigger；工作台的弹窗都由快捷键、
// ⌘K 或别处的按钮打开，没有 Trigger，焦点就落到 body。打开方在打开时记下焦点，取消时自己还回去。

/** 打开弹窗前的焦点；body 不算。 */
export function captureFocus(): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body ? active : null;
}

/**
 * 弹窗收起后把焦点还给 `target`；它已随导航或面板关闭卸下、或聚焦不了时改调 `fallback`（例如交还焦点窗格的终端）。
 * 等一帧再还，弹窗的焦点陷阱那时已经撤掉。
 */
export function returnFocus(target: HTMLElement | null, fallback?: () => void): void {
  requestAnimationFrame(() => {
    // 已卸下、在已关闭还没退场完的弹层里（⌘K 面板关上后还挂着一会儿），或聚焦不了时，改走 fallback。
    if (target?.isConnected && !target.closest('[data-state="closed"]'))
      target.focus({ preventScroll: true });
    if (!target || document.activeElement !== target) fallback?.();
  });
}

/** 给 DialogContent 的 onCloseAutoFocus：不让 Radix 把焦点扔给不存在的 Trigger（落到 body），由打开方处理。 */
export function keepCloseFocus(event: Event): void {
  event.preventDefault();
}

/**
 * 打开方记录/归还焦点的成对入口（SIGO-195 review A3）：打开弹窗前 `capture`，取消时 `restore`。
 * 成功后进入新页面时调用 `forget`，不把焦点还给已经离开的按钮。
 */
export function useFocusReturn(): {
  capture: () => void;
  restore: (fallback?: () => void) => void;
  forget: () => void;
} {
  const opener = useRef<HTMLElement | null>(null);
  return {
    capture: () => {
      opener.current = captureFocus();
    },
    restore: (fallback?: () => void) => {
      const target = opener.current;
      opener.current = null;
      returnFocus(target, fallback);
    },
    forget: () => {
      opener.current = null;
    },
  };
}
