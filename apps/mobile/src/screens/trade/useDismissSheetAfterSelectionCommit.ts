import { useEffect, useRef } from "react";

const NO_PENDING_SELECTION = Symbol("no-pending-selection");

/**
 * 选择已进入 React 提交后再启动退场，保证关闭动画展示的是新状态。
 * `dismiss`：功能自持 sheet（ADR-0233）自己的关闭（如 `sheet.confirm`），须是稳定引用。
 */
export function useDismissSheetAfterSelectionCommit<T>(selection: T, dismiss: () => void) {
  const pendingSelectionRef = useRef<T | typeof NO_PENDING_SELECTION>(NO_PENDING_SELECTION);

  useEffect(() => {
    const pendingSelection = pendingSelectionRef.current;
    if (pendingSelection === NO_PENDING_SELECTION || !Object.is(pendingSelection, selection))
      return;
    pendingSelectionRef.current = NO_PENDING_SELECTION;
    dismiss();
  }, [selection, dismiss]);

  return {
    prepare: (nextSelection: T) => {
      pendingSelectionRef.current = nextSelection;
    },
    cancel: () => {
      pendingSelectionRef.current = NO_PENDING_SELECTION;
    },
  } as const;
}
