import { afterEach, describe, expect, it } from "vitest";

import { outcomeOrderPreferencesPort } from "./outcomeOrderPreferencesPort";
import {
  dispatchOutcomeOrderTicket,
  outcomeOrderTicketState,
  readOutcomeOrderTicketDraft,
} from "./ticket/outcomeOrderTicketState";

type Tif = "Gtc" | "Ioc" | "Alo";

function memoryAdapter(initial: Tif) {
  let current: Tif = initial;
  const listeners = new Set<() => void>();
  const writes: Tif[] = [];
  return {
    writes,
    adapter: {
      read: () => ({ timeInForce: current }),
      write: (patch: { timeInForce?: Tif }) => {
        if (patch.timeInForce === undefined) return;
        current = patch.timeInForce;
        writes.push(current);
        listeners.forEach((l) => l());
      },
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
}

describe("outcomeOrderPreferencesPort", () => {
  const initialDraft = readOutcomeOrderTicketDraft();
  afterEach(() => outcomeOrderTicketState.setState({ draft: initialDraft }));

  it("连接时把持久化 TIF 恢复进草稿，且不回写", () => {
    const { adapter, writes } = memoryAdapter("Alo");
    const stop = outcomeOrderPreferencesPort.connect(adapter);
    expect(readOutcomeOrderTicketDraft().tif).toBe("Alo");
    expect(writes).toEqual([]);
    stop();
  });

  it("草稿里改 TIF 发布给 adapter", () => {
    const { adapter, writes } = memoryAdapter("Gtc");
    const stop = outcomeOrderPreferencesPort.connect(adapter);
    dispatchOutcomeOrderTicket({ type: "setTimeInForce", timeInForce: "Ioc" }, null);
    expect(writes).toEqual(["Ioc"]);
    stop();
  });
});
