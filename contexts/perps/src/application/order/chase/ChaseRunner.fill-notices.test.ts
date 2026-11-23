import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { ChaseRunner, type ChaseClock } from "./ChaseRunner";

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

describe("ChaseRunner Fill notice", () => {
  it("只为归属当前 Chase 腿的 WS 增量 Fill 发布一次通知", async () => {
    const notices = vi.fn();
    const runner = new ChaseRunner({
      bbo: { read: () => ({ bid: new BigNumber("1896.9"), ask: new BigNumber("1897.1") }) },
      clock,
      submitter: {
        submit: vi.fn().mockResolvedValue({
          status: "accepted",
          cloid: "0x00000000000000000000000000000001",
          oid: 101,
        }),
      },
      canceler: {
        cancelAndWaitForTerminal: vi.fn().mockResolvedValue({ remainingSize: "0" }),
      },
    });
    runner.subscribeFills(notices);
    const chaseId = await runner.start({
      market,
      side: "sell",
      size: "0.02",
      reduceOnly: false,
      boundaryPrice: null,
    });

    runner.recordFillByCloid("0x00000000000000000000000000000001", {
      fillId: 1,
      size: "0.005",
      price: "1897",
      isSnapshot: true,
    });
    expect(notices).not.toHaveBeenCalled();
    expect(runner.get(chaseId)).toMatchObject({ remainingSize: "0.015", status: "active" });

    const partialFill = {
      fillId: 2,
      size: "0.005",
      price: "1897",
      isSnapshot: false,
    } as const;
    runner.recordFillByCloid("0x00000000000000000000000000000001", partialFill);
    runner.recordFillByCloid("0x00000000000000000000000000000001", partialFill);
    runner.recordFillByCloid("0x00000000000000000000000000000002", {
      fillId: 3,
      size: "1",
      price: "1",
      isSnapshot: false,
    });

    expect(notices).toHaveBeenCalledOnce();
    expect(notices).toHaveBeenLastCalledWith({
      chaseId,
      market,
      side: "sell",
      size: "0.005",
      price: "1897",
    });
    expect(runner.get(chaseId)).toMatchObject({ remainingSize: "0.01", status: "active" });

    runner.recordFillByCloid("0x00000000000000000000000000000001", {
      fillId: 4,
      size: "0.01",
      price: "1897.1",
      isSnapshot: false,
    });

    expect(notices).toHaveBeenCalledTimes(2);
    expect(runner.get(chaseId)).toMatchObject({ remainingSize: "0", status: "completed" });
  });

  it("忽略 Chase 停止后到达的延迟 Fill", async () => {
    const notices = vi.fn();
    const runner = new ChaseRunner({
      bbo: { read: () => ({ bid: new BigNumber("1896.9"), ask: new BigNumber("1897.1") }) },
      clock,
      submitter: {
        submit: vi.fn().mockResolvedValue({
          status: "accepted",
          cloid: "0x00000000000000000000000000000001",
          oid: 101,
        }),
      },
      canceler: {
        cancelAndWaitForTerminal: vi.fn().mockResolvedValue({ remainingSize: "0.02" }),
      },
    });
    runner.subscribeFills(notices);
    const chaseId = await runner.start({
      market,
      side: "sell",
      size: "0.02",
      reduceOnly: false,
      boundaryPrice: null,
    });

    runner.stopAll();
    runner.recordFillByCloid("0x00000000000000000000000000000001", {
      fillId: 1,
      size: "0.005",
      price: "1897",
      isSnapshot: false,
    });

    expect(notices).not.toHaveBeenCalled();
    expect(runner.get(chaseId)).toMatchObject({ remainingSize: "0.02", status: "stopped" });
  });
});
