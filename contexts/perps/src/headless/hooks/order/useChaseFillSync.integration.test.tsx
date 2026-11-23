// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { ChaseRunner, type ChaseClock } from "../../../application/order/chase/ChaseRunner";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { PerpsSubscriptionRepository } from "../../../infrastructure/PerpsSubscriptionRepository";
import { useChaseFillSync } from "./useChaseFillSync";

const address = "0x0000000000000000000000000000000000000001" as Address;
const cloid = "0x00000000000000000000000000000001" as const;
const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const clock: ChaseClock = {
  now: () => 1_787_000_100_000,
  every: () => () => undefined,
};

describe("useChaseFillSync", () => {
  it("真接线 subscription 与 runner，只通知权威增量 Fill", async () => {
    let listener: Parameters<PerpsSubscriptionRepository["subscribeUserFills"]>[1] | undefined;
    const sub = {
      subscribeUserFills: vi.fn((_address, next) => {
        listener = next;
        return vi.fn();
      }),
    } as unknown as PerpsSubscriptionRepository;
    const runner = new ChaseRunner({
      bbo: { read: () => ({ bid: new BigNumber("1896.9"), ask: new BigNumber("1897.1") }) },
      clock,
      submitter: {
        submit: vi.fn().mockResolvedValue({ status: "accepted", cloid, oid: 101 }),
      },
      canceler: {
        cancelAndWaitForTerminal: vi.fn().mockResolvedValue({ remainingSize: "0" }),
      },
    });
    const notices = vi.fn();
    runner.subscribeFills(notices);
    const chaseId = await runner.start({
      market,
      side: "buy",
      size: "0.03",
      reduceOnly: false,
      boundaryPrice: null,
    });

    renderHook(() => useChaseFillSync(runner, sub, address));
    act(() => {
      listener?.(
        [
          {
            oid: 1,
            cloid,
            tid: 11,
            coin: "ETH",
            side: "buy",
            px: "1897",
            sz: "0.01",
            timestamp: 1,
            fee: "0",
            closedPnl: "0",
            hash: "0x1",
          },
        ],
        true,
      );
    });
    expect(notices).not.toHaveBeenCalled();
    expect(runner.get(chaseId)).toMatchObject({ remainingSize: "0.02", status: "active" });

    act(() => {
      listener?.(
        [
          {
            oid: 1,
            cloid,
            tid: 12,
            coin: "ETH",
            side: "buy",
            px: "1897.1",
            sz: "0.02",
            timestamp: 2,
            fee: "0",
            closedPnl: "0",
            hash: "0x2",
          },
        ],
        false,
      );
    });

    expect(notices).toHaveBeenCalledOnce();
    expect(notices).toHaveBeenCalledWith({
      chaseId,
      market,
      side: "buy",
      size: "0.02",
      price: "1897.1",
    });
    expect(runner.get(chaseId)).toMatchObject({ remainingSize: "0", status: "completed" });
  });
});
