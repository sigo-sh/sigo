// `SheetScrollView` / `SheetFlashList` 共用的登记接线：挂载（且 active）期间把实例登记为原生 sheet 的 scrollable。
import { useLayoutEffect, useRef } from "react";

import { useSheetScope, type SheetScrollable } from "./sheetScope.ts";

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
