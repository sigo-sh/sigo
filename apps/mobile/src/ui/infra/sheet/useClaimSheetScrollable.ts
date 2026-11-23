// `SheetScrollView` / `SheetFlashList` 共用的登记接线：挂载（且 `active`）期间把实例登记为原生 sheet 的 scrollable。
// 用 effect 是因为这是与原生 sheet（外部系统）同步，不是派生状态；layout 阶段登记，赶在首帧绘制前把
// scrollable 交给原生（登记改变生效者 ⇒ `<Sheet>` 换 ref 引用重渲 ⇒ TrueSheet didUpdate 重新解析）。
import { useLayoutEffect, useRef } from "react";

import { useSheetScope, type SheetScrollable } from "./sheetScope";

export function useClaimSheetScrollable<T extends SheetScrollable>(active: boolean) {
  const ref = useRef<T | null>(null);
  const claim = useSheetScope()?.claimScrollable;
  useLayoutEffect(() => {
    const instance = ref.current;
    if (claim === undefined || !active || instance === null) return;
    return claim(instance);
  }, [claim, active]);
  return ref;
}
