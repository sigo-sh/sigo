import { useSyncExternalStore } from "react";
import { useShallow } from "zustand/react/shallow";

import type {
  SpotOrderTicketController,
  SpotOrderTicketSnapshot,
} from "../../../application/order/ticket/SpotOrderTicketRuntime";

/** selector 只读取已经计算的成品字段；相同选中值不通知 React。 */
export function useSpotOrderTicketSelection<T>(
  controller: SpotOrderTicketController,
  selector: (snapshot: SpotOrderTicketSnapshot) => T,
): T;
export function useSpotOrderTicketSelection<T>(
  controller: SpotOrderTicketController | undefined,
  selector: (snapshot: SpotOrderTicketSnapshot) => T,
): T | undefined;
export function useSpotOrderTicketSelection<T>(
  controller: SpotOrderTicketController | undefined,
  selector: (snapshot: SpotOrderTicketSnapshot) => T,
): T | undefined {
  const select = useShallow(selector);
  const read = () => (controller ? select(controller.display.getSnapshot()) : undefined);
  return useSyncExternalStore(
    (listener) => {
      if (!controller) return () => undefined;
      let previous = read();
      return controller.display.subscribe(() => {
        const next = read();
        if (Object.is(next, previous)) return;
        previous = next;
        listener();
      });
    },
    read,
    read,
  );
}
