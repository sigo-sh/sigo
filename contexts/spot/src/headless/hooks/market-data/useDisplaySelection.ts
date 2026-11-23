import { useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { useShallow } from "zustand/react/shallow";

import { createDisplaySubscription, type DisplaySnapshotSource } from "@sigla/shared-kernel";

export function useDisplaySelection<S, T>(
  source: DisplaySnapshotSource<S>,
  selector: (snapshot: S) => T,
  active: boolean,
): T {
  const display = useMemo(() => createDisplaySubscription(source), [source]);
  useLayoutEffect(() => display.setActive(active), [active, display]);
  const select = useShallow(selector);
  const read = () => select(display.getSnapshot());
  return useSyncExternalStore(display.subscribe, read, read);
}

export function useDisplayStore<S, T>(
  store: { readonly getState: () => S; readonly subscribe: (listener: () => void) => () => void },
  selector: (snapshot: S) => T,
  active: boolean,
): T {
  const source = useMemo(
    () => ({
      getSnapshot: () => store.getState(),
      subscribe: (listener: () => void) => store.subscribe(listener),
    }),
    [store],
  );
  return useDisplaySelection(source, selector, active);
}
