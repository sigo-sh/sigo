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

function runnerWith(submit: ChaseOrderSubmitter["submit"], unknownResolver?: ChaseUnknownResolver) {
  const clock = manualClock();
  let bbo = { bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") };
  const cancel = vi.fn().mockResolvedValue({ remainingSize: "0.25" });
  const runner = new ChaseRunner({
    bbo: { read: () => bbo },
    clock,
    submitter: { submit },
    canceler: { cancelAndWaitForTerminal: cancel },
    ...(unknownResolver ? { unknownResolver } : {}),
  });
  return {
    runner,
    clock,
    cancel,
    moveForward: () => {
      bbo = { bid: new BigNumber("2000.1"), ask: new BigNumber("2000.3") };
    },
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

describe("ChaseRunner 拒单韧性", () => {
  it.each([
    {
      name: "Post-Only",
      rejected: { status: "rejected" as const, reason: "Post only order would have matched" },
    },
    {
      name: "429",
      rejected: { status: "rejected" as const, reason: "HTTP 429 Too Many Requests" },
    },
    {
      name: "请求未发出",
      rejected: {
        status: "rejected" as const,
        reason: "wallet unavailable",
        requestSent: false,
      },
    },
  ])("$name 拒单后保持 startup pending，下一 tick 成功才发布 active", async ({ rejected }) => {
    const submit = vi
      .fn<ChaseOrderSubmitter["submit"]>()
      .mockResolvedValueOnce(rejected)
      .mockResolvedValueOnce(accepted);
    const { runner, clock, cancel } = runnerWith(submit);

    const start = runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    let settled = false;
    void start.finally(() => {
      settled = true;
    });
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    await flushAttempt();

    expect(submit).toHaveBeenCalledTimes(1);
    expect(settled).toBe(false);
    expect(runner.sessionsSnapshot()).toEqual([]);

    await clock.tick();
    const chaseId = await start;

    expect(submit).toHaveBeenCalledTimes(2);
    expect(runner.get(chaseId)).toMatchObject({ status: "active", currentLeg: { oid: 101 } });
    expect(cancel).not.toHaveBeenCalled();
  });

  it("持续 429 在有界 startup policy 后停止并只发布一次失败 notice", async () => {
    const submit = vi.fn<ChaseOrderSubmitter["submit"]>().mockResolvedValue({
      status: "rejected",
      reason: "HTTP 429 Too Many Requests",
    });
    const { runner, clock } = runnerWith(submit);
    const failure = vi.fn();
    runner.subscribeFailures(failure);

    const start = runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    await vi.waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    await flushAttempt();
    await clock.tick();
    await flushAttempt();
    await clock.tick();

    await expect(start).rejects.toThrow("HTTP 429 Too Many Requests");
    expect(submit).toHaveBeenCalledTimes(3);
    expect(runner.sessionsSnapshot()).toEqual([]);
    expect(failure).toHaveBeenCalledOnce();
    expect(failure).toHaveBeenCalledWith({
      chaseId: expect.stringMatching(/^chase-/),
      reason: "HTTP 429 Too Many Requests",
    });

    await clock.tick();
    expect(submit).toHaveBeenCalledTimes(3);
    expect(failure).toHaveBeenCalledOnce();
  });

  it("其它明确拒单停止、不撤单，并把 HL 原因交还调用方", async () => {
    const submit = vi.fn<ChaseOrderSubmitter["submit"]>().mockResolvedValue({
      status: "rejected",
      reason: "Insufficient margin",
    });
    const { runner, clock, cancel } = runnerWith(submit);

    await expect(
      runner.start({
        market,
        side: "buy",
        size: "0.25",
        reduceOnly: false,
        boundaryPrice: null,
      }),
    ).rejects.toThrow("Insufficient margin");
    await clock.tick();

    expect(submit).toHaveBeenCalledTimes(1);
    expect(runner.sessionsSnapshot()).toEqual([]);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("运行中其它明确拒单只通知一次可读原因", async () => {
    const submit = vi
      .fn<ChaseOrderSubmitter["submit"]>()
      .mockResolvedValueOnce(accepted)
      .mockResolvedValueOnce({ status: "rejected", reason: "Market is delisted" });
    const { runner, clock, moveForward } = runnerWith(submit);
    const failure = vi.fn();
    runner.subscribeFailures(failure);
    const chaseId = await runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    moveForward();

    await clock.tick();
    await clock.tick();

    expect(failure).toHaveBeenCalledOnce();
    expect(failure).toHaveBeenCalledWith({ chaseId, reason: "Market is delisted" });
  });

  it("结果未知按原 cloid 等 reconcile，期间不重下也不撤单", async () => {
    const submit = vi.fn<ChaseOrderSubmitter["submit"]>().mockResolvedValue({
      status: "unknown",
      cloid: accepted.cloid,
    });
    const resolve = vi
      .fn<ChaseUnknownResolver["resolve"]>()
      .mockResolvedValueOnce({ status: "unknown" })
      .mockResolvedValueOnce({ status: "open", oid: 101 });
    const { runner, clock, cancel } = runnerWith(submit, { resolve });

    const start = runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
    await flushAttempt();
    await clock.tick();
    expect(runner.sessionsSnapshot()).toEqual([]);
    await clock.tick();
    const chaseId = await start;

    expect(submit).toHaveBeenCalledTimes(1);
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(resolve).toHaveBeenCalledWith(market, accepted.cloid);
    expect(runner.get(chaseId)).toMatchObject({ status: "active", currentLeg: { oid: 101 } });
    expect(cancel).not.toHaveBeenCalled();
  });

  it("unknown 首腿对账到 fully-filled terminal 时完成 startup", async () => {
    const submit = vi.fn<ChaseOrderSubmitter["submit"]>().mockResolvedValue({
      status: "unknown",
      cloid: accepted.cloid,
    });
    const resolve = vi
      .fn<ChaseUnknownResolver["resolve"]>()
      .mockResolvedValue({ status: "terminal", remainingSize: "0" });
    const { runner, clock } = runnerWith(submit, { resolve });
    const start = runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
    await flushAttempt();
    await clock.tick();
    const chaseId = await start;

    expect(runner.get(chaseId)).toMatchObject({
      status: "completed",
      remainingSize: "0",
      filledNotional: "0",
    });
    runner.recordFillByCloid(accepted.cloid, {
      fillId: 1,
      size: "0.25",
      price: "2000",
      isSnapshot: false,
    });
    expect(runner.get(chaseId)?.remainingSize).toBe("0");
  });

  it("unknown 首腿对账到未全量成交的 terminal 时失败且不重下", async () => {
    const submit = vi.fn<ChaseOrderSubmitter["submit"]>().mockResolvedValue({
      status: "unknown",
      cloid: accepted.cloid,
    });
    const resolve = vi
      .fn<ChaseUnknownResolver["resolve"]>()
      .mockResolvedValue({ status: "terminal", remainingSize: "0.15" });
    const { runner, clock } = runnerWith(submit, { resolve });
    const failure = vi.fn();
    runner.subscribeFailures(failure);
    const start = runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
    await flushAttempt();

    await clock.tick();

    await expect(start).rejects.toThrow("terminal before resting");
    expect(submit).toHaveBeenCalledOnce();
    expect(runner.sessionsSnapshot()).toEqual([]);
    expect(failure).toHaveBeenCalledOnce();
    await clock.tick();
    expect(failure).toHaveBeenCalledOnce();
  });

  it("stopAll 后迟到的 startup reconcile 不会复活会话", async () => {
    let finishResolve: ((resolution: { status: "open"; oid: number }) => void) | undefined;
    const submit = vi.fn<ChaseOrderSubmitter["submit"]>().mockResolvedValue({
      status: "unknown",
      cloid: accepted.cloid,
    });
    const resolve = vi.fn<ChaseUnknownResolver["resolve"]>().mockImplementation(
      () =>
        new Promise((complete) => {
          finishResolve = complete;
        }),
    );
    const { runner, clock } = runnerWith(submit, { resolve });
    const start = runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    const rejected = expect(start).rejects.toThrow(
      "Chase startup stopped because trading is unavailable",
    );
    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
    await flushAttempt();
    const reconcile = clock.tick();
    await vi.waitFor(() => expect(resolve).toHaveBeenCalledOnce());

    runner.stopAll();
    finishResolve?.({ status: "open", oid: 101 });
    await reconcile;

    await rejected;
    expect(runner.sessionsSnapshot()).toEqual([]);
  });

  it("unknown 对账到 rejected 时停止并只通知一次", async () => {
    const submit = vi.fn<ChaseOrderSubmitter["submit"]>().mockResolvedValue({
      status: "unknown",
      cloid: accepted.cloid,
    });
    const resolve = vi
      .fn<ChaseUnknownResolver["resolve"]>()
      .mockResolvedValue({ status: "rejected", reason: "Order rejected by authority" });
    const { runner, clock } = runnerWith(submit, { resolve });
    const failure = vi.fn();
    runner.subscribeFailures(failure);
    const start = runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
    await flushAttempt();
    await clock.tick();
    await expect(start).rejects.toThrow("Order rejected by authority");
    await clock.tick();

    expect(runner.sessionsSnapshot()).toEqual([]);
    expect(failure).toHaveBeenCalledOnce();
  });
});
