import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import {
  ChaseRunner,
  type ChaseClock,
  type ChaseOrderSubmitter,
  type ChaseUnknownResolver,
} from "./ChaseRunner";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

function manualClock(): ChaseClock & { tick(): Promise<void> } {
  let callback: (() => Promise<void>) | undefined;
  return {
    now: () => 1_787_000_100_000,
    every: (_interval, next) => {
      callback = next;
      return () => {
        callback = undefined;
      };
    },
    tick: async () => callback?.(),
  };
}

function flushAttempt(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const accepted = {
  status: "accepted" as const,
  cloid: "0x00000000000000000000000000000001" as const,
  oid: 101,
};

function runnerWith(resolve: ChaseUnknownResolver["resolve"], cancel = vi.fn()) {
  const clock = manualClock();
  const submit = vi.fn<ChaseOrderSubmitter["submit"]>().mockResolvedValue(accepted);
  const runner = new ChaseRunner({
    bbo: { read: () => ({ bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") }) },
    clock,
    submitter: { submit },
    canceler: { cancelAndWaitForTerminal: cancel },
    unknownResolver: { resolve },
  });
  return { runner, clock, cancel, submit };
}

describe("ChaseRunner 外部终态侦测（SIGLA-1316）", () => {
  it("腿被外部 cancel（Open Orders 消失）后会话自动转 stopped 并播报 terminated", async () => {
    const resolve = vi
      .fn<ChaseUnknownResolver["resolve"]>()
      .mockResolvedValue({ status: "terminal", remainingSize: "0.25" });
    const { runner, cancel } = runnerWith(resolve);
    const terminated = vi.fn();
    runner.subscribeTerminated(terminated);
    const chaseId = await runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });

    runner.reportDisappearedLegs([accepted.cloid]);
    await vi.waitFor(() => expect(resolve).toHaveBeenCalledWith(market, accepted.cloid));
    await flushAttempt();

    expect(runner.get(chaseId)).toMatchObject({
      status: "stopped",
      currentLeg: null,
      remainingSize: "0.25",
    });
    expect(runner.active()).toEqual([]);
    expect(terminated).toHaveBeenCalledWith({ chaseId });
    expect(cancel).not.toHaveBeenCalled();
  });

  it("部分成交后外部撤腿：已成交量正确计入账本，不重复扣减", async () => {
    const resolve = vi
      .fn<ChaseUnknownResolver["resolve"]>()
      .mockResolvedValue({ status: "terminal", remainingSize: "0.1" });
    const { runner } = runnerWith(resolve);
    const chaseId = await runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    // 先经既有 fills 流记一笔部分成交（Runner 的通常账本入口）。
    runner.recordFillByCloid(accepted.cloid, {
      fillId: 1,
      size: "0.1",
      price: "2000",
      isSnapshot: false,
    });
    expect(runner.get(chaseId)?.remainingSize).toBe("0.15");

    runner.reportDisappearedLegs([accepted.cloid]);
    await vi.waitFor(() => expect(runner.get(chaseId)?.status).toBe("stopped"));

    // 权威 terminal remainingSize（0.1）与已经过 fills 流计入的量一致，不应二次扣减。
    expect(runner.get(chaseId)).toMatchObject({ status: "stopped", remainingSize: "0.1" });
  });

  it("Runner 自己 reprice 发起的 cancel 不会被误判成外部终止", async () => {
    let bbo = { bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") };
    const resolve = vi.fn<ChaseUnknownResolver["resolve"]>();
    const cancel = vi.fn(async () => {
      // cancel 在途时报告同一 cloid 消失——应被 selfCancelingCloids 过滤掉。
      runner.reportDisappearedLegs([accepted.cloid]);
      return { remainingSize: "0.25" };
    });
    const clock = manualClock();
    const submit = vi
      .fn<ChaseOrderSubmitter["submit"]>()
      .mockResolvedValueOnce(accepted)
      .mockResolvedValue({
        status: "accepted",
        cloid: "0x00000000000000000000000000000002",
        oid: 102,
      });
    const runner = new ChaseRunner({
      bbo: { read: () => bbo },
      clock,
      submitter: { submit },
      canceler: { cancelAndWaitForTerminal: cancel },
      unknownResolver: { resolve },
    });
    const chaseId = await runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });

    bbo = { bid: new BigNumber("2000.1"), ask: new BigNumber("2000.3") };
    await clock.tick();
    await flushAttempt();

    expect(cancel).toHaveBeenCalledOnce();
    expect(resolve).not.toHaveBeenCalled();
    expect(runner.get(chaseId)).toMatchObject({ status: "active", currentLeg: { oid: 102 } });
  });

  it("Terminate 发起的 cancel 期间报告同一腿消失，不触发重复终止逻辑", async () => {
    const resolve = vi.fn<ChaseUnknownResolver["resolve"]>();
    const cancel = vi.fn(async () => {
      runner.reportDisappearedLegs([accepted.cloid]);
      return { remainingSize: "0.25" };
    });
    const { runner } = runnerWith(resolve, cancel);
    const terminated = vi.fn();
    runner.subscribeTerminated(terminated);
    const chaseId = await runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });

    await runner.terminate(chaseId);

    expect(resolve).not.toHaveBeenCalled();
    expect(terminated).not.toHaveBeenCalled();
    expect(runner.get(chaseId)).toMatchObject({ status: "stopped", currentLeg: null });
  });

  it("权威源仍判腿 open（WS 帧过期假阳性）时忽略、继续追价", async () => {
    const resolve = vi
      .fn<ChaseUnknownResolver["resolve"]>()
      .mockResolvedValue({ status: "open", oid: accepted.oid });
    const { runner } = runnerWith(resolve);
    const terminated = vi.fn();
    runner.subscribeTerminated(terminated);
    const chaseId = await runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });

    runner.reportDisappearedLegs([accepted.cloid]);
    await vi.waitFor(() => expect(resolve).toHaveBeenCalledOnce());
    await flushAttempt();

    expect(terminated).not.toHaveBeenCalled();
    expect(runner.get(chaseId)).toMatchObject({ status: "active", currentLeg: { oid: 101 } });
  });
});
