// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";

import { EarnAction, type EarnActionOperation } from "../domain/EarnAction";
import { useEarnActions } from "./useEarnActions";

const ADDRESS = "0x1111111111111111111111111111111111111111" as Address;

function action(operation: EarnActionOperation, time: number) {
  return new EarnAction({
    time,
    hash: `0x${String(time)}`,
    token: "USDC",
    operation,
    amount: "1",
    interestAmount: "0",
  });
}

const listeners: Array<(actions: EarnAction[]) => void> = [];
const unsubscribe = vi.fn();
const ledger = {
  read: vi.fn(() => Promise.resolve([action("supply", 1), action("borrow", 2)])),
  subscribe: vi.fn((_user: Address, onActions: (actions: EarnAction[]) => void) => {
    listeners.push(onActions);
    return unsubscribe;
  }),
};

vi.mock("./lendingRuntimeSlot", () => ({ useEarnActionLedger: () => ledger }));

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Wrapper({ children }: { readonly children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return renderHook(() => useEarnActions(ADDRESS, ACTIVE_MARKET_DATA_DEMAND), {
    wrapper: Wrapper,
  });
}

describe("useEarnActions", () => {
  it("REST 首屏新→旧；WS 增量去重并入，无需刷新", async () => {
    const { result, unmount } = mount();
    await waitFor(() => expect(result.current.data).toHaveLength(2));
    expect(result.current.data?.map((item) => item.time)).toEqual([2, 1]);

    // WS 快照与 REST 重叠 + 一条新写入。
    act(() => listeners.at(-1)?.([action("supply", 1), action("repay", 3)]));

    await waitFor(() => expect(result.current.data).toHaveLength(3));
    expect(result.current.data?.map((item) => item.operation)).toEqual([
      "repay",
      "borrow",
      "supply",
    ]);
    expect(ledger.read).toHaveBeenCalledOnce();

    unmount();
    expect(unsubscribe).toHaveBeenCalled();
  });
});
