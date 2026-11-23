import type { InfoClient } from "@nktkas/hyperliquid";
import { expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { createOutcomeRuntime } from "./outcomeRuntime";

function runtime(network: "mainnet" | "testnet") {
  return createOutcomeRuntime({
    network,
    infoClient: {} as InfoClient,
    ...new FakeSubscriptionClient().realtime(),
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  });
}

it("同账户重挂载保留 unknown，账户与网络隔离，迟到确认只解除原会话", () => {
  const testnet = runtime("testnet");
  const mainnet = runtime("mainnet");
  const address = "0x1111111111111111111111111111111111111111" as Address;
  const other = "0x2222222222222222222222222222222222222222" as Address;
  const original = testnet.orderSessionFor(address);
  const { cloid } = original.register("#70030");
  original.markUnknown(cloid);
  expect(testnet.orderSessionFor(address).get(cloid)?.status).toBe("unknown");
  expect(testnet.orderSessionFor(other).get(cloid)).toBeUndefined();
  expect(mainnet.orderSessionFor(address).get(cloid)).toBeUndefined();
  original.markFilled(cloid);
  expect(testnet.orderSessionFor(address).get(cloid)?.status).toBe("filled");
});
