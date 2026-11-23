// @vitest-environment jsdom
import type { ReactNode } from "react";
import type { InfoClient } from "@nktkas/hyperliquid";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { OutcomeRuntimeProvider } from "../providers/OutcomeRuntimeProvider";
import { useOutcomeRawOrderBook } from "./useOutcomeRawOrderBook";

it("未分组源共享同 coin 订阅，切 coin 不泄漏旧报价，卸载退订", async () => {
  const client = new FakeSubscriptionClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <OutcomeRuntimeProvider
      deps={{
        infoClient: {} as InfoClient,
        ...client.realtime(),
        network: "testnet",
        orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
        isOnline: () => true,
      }}
    >
      {children}
    </OutcomeRuntimeProvider>
  );
  const { result, rerender, unmount } = renderHook(
    ({ coin }) => [
      useOutcomeRawOrderBook(coin, ACTIVE_MARKET_DATA_DEMAND),
      useOutcomeRawOrderBook(coin, ACTIVE_MARKET_DATA_DEMAND),
    ],
    { wrapper, initialProps: { coin: "#100" as string | undefined } },
  );
  await waitFor(() => expect(client.opened).toEqual(["l2Book:#100"]));
  act(() =>
    client.push(
      "l2Book",
      { coin: "#100" },
      {
        coin: "#100",
        time: 1,
        levels: [[{ px: "0.79", sz: "2", n: 1 }], [{ px: "0.919", sz: "3", n: 1 }]],
      },
    ),
  );
  await waitFor(() => expect(result.current[0]?.bids[0]?.px).toBe("0.79"));
  expect(result.current[1]).toBe(result.current[0]);
  rerender({ coin: "#200" });
  expect(result.current).toEqual([undefined, undefined]);
  await waitFor(() => expect(client.closed).toContain("l2Book:#100"));
  await waitFor(() => expect(client.opened).toContain("l2Book:#200"));
  unmount();
  await waitFor(() => expect(client.closed).toContain("l2Book:#200"));
});
