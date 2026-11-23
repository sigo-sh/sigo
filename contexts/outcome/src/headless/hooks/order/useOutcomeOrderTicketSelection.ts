import { useSyncExternalStore } from "react";
import { useShallow } from "zustand/react/shallow";

import type {
  OutcomeOrderTicketController,
  OutcomeOrderTicketSnapshot,
} from "../../../application/order/ticket/OutcomeOrderTicketRuntime";

/** selector 只读取已经计算的成品字段；相同选中值不通知 React。 */
export function useOutcomeOrderTicketSelection<T>(
  controller: OutcomeOrderTicketController,
  selector: (snapshot: OutcomeOrderTicketSnapshot) => T,
): T;
export function useOutcomeOrderTicketSelection<T>(
  controller: OutcomeOrderTicketController | undefined,
  selector: (snapshot: OutcomeOrderTicketSnapshot) => T,
): T | undefined;
export function useOutcomeOrderTicketSelection<T>(
  controller: OutcomeOrderTicketController | undefined,
  selector: (snapshot: OutcomeOrderTicketSnapshot) => T,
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
