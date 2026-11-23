import { useState, type ReactNode } from "react";

import {
  OrderFormFocusContext,
  type OrderFormFocusApi,
  type OrderFormFocusTarget,
} from "./orderFormFocus";

export function OrderFormFocusProvider({ children }: { readonly children: ReactNode }) {
  const [api] = useState<OrderFormFocusApi>(() => {
    const map = new Map<OrderFormFocusTarget, () => void>();
    return {
      register(target, focus) {
        map.set(target, focus);
        return () => {
          if (map.get(target) === focus) map.delete(target);
        };
      },
      focus(target) {
        map.get(target)?.();
      },
    };
  });
  return <OrderFormFocusContext value={api}>{children}</OrderFormFocusContext>;
}
