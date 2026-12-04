import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";

// 布局被别处改动（Herdr App 结束程序后移走窗格、另一台设备关窗格）时，持有焦点的元素可能随窗格卸下：
// 相邻窗格移走后分栏折叠，剩下的窗格换了父节点会重新挂载；持焦点的窗格自己被移走也一样。浏览器把焦点
// 落到 body，按键不再进任何终端。和 Herdr App 一致，焦点交给布局里当前的焦点窗格，原来在输入的继续输入。

interface HeldFocus {
  spaceId: string;
  tabId: string;
  element: Element;
  /** 焦点在终端输入框里（不只是输出区）。 */
  input: boolean;
}

export interface PaneFocusRecoveryTarget {
  spaceId: string;
  tabId: string;
}

/**
 * 记下主区里最后持有焦点的元素；提交后它已不在文档里、焦点落回 body 时，调 `restore` 把焦点交给当前标签的焦点窗格。
 * 用户自己把焦点移出主区（点侧栏、点空白处）时元素仍在文档里，不会触发。`deferred()` 为真（本机的布局改动还在途、
 * 自己会安排焦点）时先不动，留到之后的提交再核对。
 */
export function usePaneFocusRecovery(
  stage: HTMLElement | null,
  current: PaneFocusRecoveryTarget | undefined,
  restore: (input: boolean) => void,
  deferred: () => boolean,
): void {
  const held = useRef<HeldFocus>(undefined);
  useEffect(() => {
    if (!stage) return;
    function record(event: FocusEvent) {
      held.current = heldFocus(stage, event.target);
    }
    held.current = heldFocus(stage, document.activeElement);
    document.addEventListener("focusin", record, true);
    return () => document.removeEventListener("focusin", record, true);
  }, [stage]);

  const recover = useEffectEvent(() => {
    const previous = held.current;
    if (!previous || previous.element.isConnected || deferred()) return;
    held.current = undefined;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    if (previous.spaceId !== current?.spaceId || previous.tabId !== current.tabId) return;
    restore(previous.input);
  });
  // 每次提交后核对：卸下发生在提交里，窗格重新挂载的元素此时已在文档里。
  useLayoutEffect(() => {
    recover();
  });
}

function heldFocus(stage: HTMLElement | null, target: EventTarget | null): HeldFocus | undefined {
  if (!stage || !(target instanceof Element) || !stage.contains(target)) return undefined;
  const panel = target.closest("[data-scene-space][data-scene-tab]");
  const spaceId = panel?.getAttribute("data-scene-space");
  const tabId = panel?.getAttribute("data-scene-tab");
  if (!spaceId || !tabId || !target.closest("[data-layout-pane]")) return undefined;
  const input = target instanceof HTMLTextAreaElement && !!target.closest(".terminal-viewport");
  return { spaceId, tabId, element: target, input };
}
