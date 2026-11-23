import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { decodeChaseCloid } from "../../../domain/calculators/chaseCloid";
import type { ChaseBbo } from "../../../domain/calculators/chasePriceDecision";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { ChaseRunner, type ChaseClock, type ChaseOrderSubmitter } from "./ChaseRunner";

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
    every: (_intervalMs, next) => {
      callback = next;
      return () => {
        callback = undefined;
      };
    },
    tick: async () => callback?.(),
  };
}

function flushPromises(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("ChaseRunner", () => {
  it("外部停机停止全部会话且不撤残留腿", async () => {
    const cancel = vi.fn();
    const runner = new ChaseRunner({
      bbo: { read: () => ({ bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") }) },
      clock: manualClock(),
      submitter: {
        submit: vi.fn().mockResolvedValue({
          status: "accepted",
          cloid: "0x00000000000000000000000000000001",
          oid: 101,
        }),
      },
      canceler: { cancelAndWaitForTerminal: cancel },
    });
    await runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });

    runner.stopAll();

    expect(runner.active()).toEqual([]);
    expect(runner.sessionsSnapshot()[0]).toMatchObject({
      status: "stopped",
      currentLeg: { oid: 101 },
    });
    expect(cancel).not.toHaveBeenCalled();
  });

  it("终止会话会撤掉残留腿、通知观察者并保留 stopped 记录", async () => {
    const cancel = vi.fn().mockResolvedValue({ remainingSize: "0.15" });
    const listener = vi.fn();
    const runner = new ChaseRunner({
      bbo: { read: () => ({ bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") }) },
      clock: manualClock(),
      submitter: {
        submit: vi.fn().mockResolvedValue({
          status: "accepted",
          cloid: "0x00000000000000000000000000000001",
          oid: 101,
        }),
      },
      canceler: { cancelAndWaitForTerminal: cancel },
    });
    const unsubscribe = runner.subscribe(listener);
    const chaseId = await runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });

    await runner.terminate(chaseId);

    expect(cancel).toHaveBeenCalledWith(market, expect.objectContaining({ oid: 101 }));
    expect(runner.active()).toEqual([]);
    expect(runner.sessionsSnapshot()).toEqual([
      expect.objectContaining({
        chaseId,
        status: "stopped",
        currentLeg: null,
        remainingSize: "0.15",
      }),
    ]);
    expect(listener).toHaveBeenCalled();
    unsubscribe();
  });

  it("submit ack 在途时 stopAll 会终止 startup，迟到 ack 不发布假会话", async () => {
    let finishSubmit:
      ((result: Awaited<ReturnType<ChaseOrderSubmitter["submit"]>>) => void) | undefined;
    const cancel = vi.fn().mockResolvedValue({ remainingSize: "0.25" });
    const runner = new ChaseRunner({
      bbo: { read: () => ({ bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") }) },
      clock: manualClock(),
      submitter: {
        submit: () =>
          new Promise((resolve) => {
            finishSubmit = resolve;
          }),
      },
      canceler: { cancelAndWaitForTerminal: cancel },
    });
    const started = runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    runner.stopAll();
    finishSubmit?.({
      status: "accepted",
      cloid: "0x00000000000000000000000000000001",
      oid: 101,
    });
    await expect(started).rejects.toThrow("trading is unavailable");
    await flushPromises();

    expect(cancel).not.toHaveBeenCalled();
    expect(runner.sessionsSnapshot()).toEqual([]);
  });

  it("在途重定价撤单失败后，终止会重试撤掉旧腿", async () => {
    const clock = manualClock();
    let bbo: ChaseBbo = { bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") };
    let rejectCancel: ((reason: Error) => void) | undefined;
    const cancel = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectCancel = reject;
          }),
      )
      .mockResolvedValueOnce({ remainingSize: "0.25" });
    const runner = new ChaseRunner({
      bbo: { read: () => bbo },
      clock,
      submitter: {
        submit: vi.fn().mockResolvedValue({
          status: "accepted",
          cloid: "0x00000000000000000000000000000001",
          oid: 101,
        }),
      },
      canceler: { cancelAndWaitForTerminal: cancel },
    });
    const chaseId = await runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    bbo = { bid: new BigNumber("2000.1"), ask: new BigNumber("2000.3") };

    const repricing = clock.tick();
    await Promise.resolve();
    const terminated = runner.terminate(chaseId);
    rejectCancel?.(new Error("cancel failed"));
    await repricing;
    await terminated;

    expect(cancel).toHaveBeenCalledTimes(2);
    expect(runner.get(chaseId)).toMatchObject({ status: "stopped", currentLeg: null });
  });

  it("启动后立即在追价决策价格挂出一张带 cloid 的 Alo 腿", async () => {
    const clock = manualClock();
    const submit = vi.fn<ChaseOrderSubmitter["submit"]>().mockResolvedValue({
      status: "accepted",
      cloid: "0x00000000000000000000000000000001",
      oid: 101,
    });
    const runner = new ChaseRunner({
      bbo: { read: () => ({ bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") }) },
      clock,
      submitter: { submit },
      canceler: {
        cancelAndWaitForTerminal: vi.fn().mockResolvedValue({ remainingSize: "0.25" }),
      },
    });

    const chaseId = await runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });

    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "limit",
        market,
        side: "buy",
        size: "0.25",
        price: "2000",
        tif: "Alo",
        reduceOnly: false,
      }),
    );
    const submitted = submit.mock.calls[0]?.[0];
    expect(submitted?.cloid && decodeChaseCloid(submitted.cloid, 1_787_000_100_000)).toMatchObject({
      chaseId,
      totalLots: "2500",
      legIndex: 0,
    });
    expect(runner.get(chaseId)).toMatchObject({
      status: "active",
      remainingSize: "0.25",
      currentLeg: {
        cloid: "0x00000000000000000000000000000001",
        oid: 101,
        price: "2000",
      },
    });
  });

  it("盘口前进时先撤旧腿再挂新腿，盘口后退时不动作", async () => {
    const events: string[] = [];
    const clock = manualClock();
    let bbo: ChaseBbo = { bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") };
    const submit = vi.fn<ChaseOrderSubmitter["submit"]>().mockImplementation(async (vars) => {
      events.push(`submit:${vars.price}`);
      const sequence = events.filter((event) => event.startsWith("submit:")).length;
      return {
        status: "accepted",
        cloid: `0x${sequence.toString().padStart(32, "0")}`,
        oid: 100 + sequence,
      };
    });
    const runner = new ChaseRunner({
      bbo: { read: () => bbo },
      clock,
      submitter: { submit },
      canceler: {
        cancelAndWaitForTerminal: async (_market, leg) => {
          events.push(`cancel:${leg.oid}`);
          return { remainingSize: leg.size };
        },
      },
    });
    const chaseId = await runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });

    bbo = { bid: new BigNumber("1999.8"), ask: new BigNumber("2000.1") };
    await clock.tick();
    expect(events).toEqual(["submit:2000"]);

    bbo = { bid: new BigNumber("2000.1"), ask: new BigNumber("2000.3") };
    await clock.tick();
    expect(events).toEqual(["submit:2000", "cancel:101", "submit:2000.2"]);
    expect(runner.get(chaseId)?.currentLeg?.oid).toBe(102);
  });

  it.each([
    {
      side: "buy" as const,
      boundaryPrice: new BigNumber("2000.1"),
      movedBbo: { bid: new BigNumber("2001"), ask: new BigNumber("2001.2") },
    },
    {
      side: "sell" as const,
      boundaryPrice: new BigNumber("1999.9"),
      movedBbo: { bid: new BigNumber("1998.8"), ask: new BigNumber("1999") },
    },
  ])("$side 触及固定边界后留在边界且会话保持 active", async (testCase) => {
    const clock = manualClock();
    let bbo: ChaseBbo = { bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") };
    const submit = vi.fn<ChaseOrderSubmitter["submit"]>().mockResolvedValue({
      status: "accepted",
      cloid: "0x00000000000000000000000000000001",
      oid: 101,
    });
    const runner = new ChaseRunner({
      bbo: { read: () => bbo },
      clock,
      submitter: { submit },
      canceler: {
        cancelAndWaitForTerminal: vi.fn().mockResolvedValue({ remainingSize: "0.25" }),
      },
    });
    const chaseId = await runner.start({
      market,
      side: testCase.side,
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: testCase.boundaryPrice,
    });

    bbo = testCase.movedBbo;
    await clock.tick();
    await clock.tick();

    expect(submit).toHaveBeenLastCalledWith(
      expect.objectContaining({ price: testCase.boundaryPrice.toFixed() }),
    );
    expect(submit).toHaveBeenCalledTimes(2);
    expect(runner.get(chaseId)).toMatchObject({ status: "active" });
  });

  it("部分成交后只用剩余量续追，全部成交后移出活跃集合", async () => {
    const clock = manualClock();
    let bbo: ChaseBbo = { bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") };
    const submit = vi
      .fn<ChaseOrderSubmitter["submit"]>()
      .mockResolvedValueOnce({
        status: "accepted",
        cloid: "0x00000000000000000000000000000001",
        oid: 101,
      })
      .mockResolvedValueOnce({
        status: "accepted",
        cloid: "0x00000000000000000000000000000002",
        oid: 102,
      });
    const runner = new ChaseRunner({
      bbo: { read: () => bbo },
      clock,
      submitter: { submit },
      canceler: {
        cancelAndWaitForTerminal: vi.fn().mockResolvedValue({ remainingSize: "0.15" }),
      },
    });
    const chaseId = await runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });

    runner.recordFillByCloid("0x00000000000000000000000000000001", {
      fillId: 1,
      size: "0.1",
      price: "2000",
      isSnapshot: false,
    });
    bbo = { bid: new BigNumber("2000.1"), ask: new BigNumber("2000.3") };
    await clock.tick();
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ size: "0.15" }));
    expect(runner.get(chaseId)).toMatchObject({
      remainingSize: "0.15",
      filledNotional: "200",
    });

    runner.recordFillByCloid("0x00000000000000000000000000000002", {
      fillId: 2,
      size: "0.15",
      price: "2001",
      isSnapshot: false,
    });
    expect(runner.active()).toEqual([]);
    expect(runner.get(chaseId)).toMatchObject({ status: "completed", remainingSize: "0" });
  });

  it("某个会话仍有写操作在途时跳过后续 tick", async () => {
    const clock = manualClock();
    let bbo: ChaseBbo = { bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") };
    let finishReprice:
      ((result: Awaited<ReturnType<ChaseOrderSubmitter["submit"]>>) => void) | undefined;
    const submit = vi
      .fn<ChaseOrderSubmitter["submit"]>()
      .mockResolvedValueOnce({
        status: "accepted",
        cloid: "0x00000000000000000000000000000001",
        oid: 101,
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishReprice = resolve;
          }),
      );
    const runner = new ChaseRunner({
      bbo: { read: () => bbo },
      clock,
      submitter: { submit },
      canceler: {
        cancelAndWaitForTerminal: vi.fn().mockResolvedValue({ remainingSize: "0.25" }),
      },
    });
    await runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    bbo = { bid: new BigNumber("2000.1"), ask: new BigNumber("2000.3") };

    const inFlightTick = clock.tick();
    await Promise.resolve();
    await clock.tick();
    expect(submit).toHaveBeenCalledTimes(2);
    finishReprice?.({
      status: "accepted",
      cloid: "0x00000000000000000000000000000002",
      oid: 102,
    });
    await inFlightTick;
  });

  it("本期遇到提交失败时停止会话", async () => {
    const runner = new ChaseRunner({
      bbo: { read: () => ({ bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") }) },
      clock: manualClock(),
      submitter: {
        submit: vi
          .fn()
          .mockResolvedValue({ status: "rejected", reason: "Chase order failed to start" }),
      },
      canceler: {
        cancelAndWaitForTerminal: vi.fn().mockResolvedValue({ remainingSize: "0.25" }),
      },
    });

    await expect(
      runner.start({
        market,
        side: "buy",
        size: "0.25",
        reduceOnly: false,
        boundaryPrice: null,
      }),
    ).rejects.toThrow("Chase order failed to start");
    expect(runner.active()).toEqual([]);
  });

  it("首次 BBO 未就绪时不谎报启动成功", async () => {
    const submit = vi.fn<ChaseOrderSubmitter["submit"]>();
    const runner = new ChaseRunner({
      bbo: { read: () => undefined },
      clock: manualClock(),
      submitter: { submit },
      canceler: {
        cancelAndWaitForTerminal: vi.fn().mockResolvedValue({ remainingSize: "0.25" }),
      },
    });

    const started = runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    await flushPromises();

    expect(runner.sessionsSnapshot()).toEqual([]);
    expect(submit).not.toHaveBeenCalled();

    runner.stopAll();
    await expect(started).rejects.toThrow("trading is unavailable");
    expect(submit).not.toHaveBeenCalled();
  });

  it("撤单等待终态期间到账的 fill 会先扣减，再按最新剩余量重挂", async () => {
    const clock = manualClock();
    let bbo: ChaseBbo = { bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") };
    let finishCancel: ((result: { readonly remainingSize: string }) => void) | undefined;
    const submit = vi
      .fn<ChaseOrderSubmitter["submit"]>()
      .mockResolvedValueOnce({
        status: "accepted",
        cloid: "0x00000000000000000000000000000001",
        oid: 101,
      })
      .mockResolvedValueOnce({
        status: "accepted",
        cloid: "0x00000000000000000000000000000002",
        oid: 102,
      });
    const runner = new ChaseRunner({
      bbo: { read: () => bbo },
      clock,
      submitter: { submit },
      canceler: {
        cancelAndWaitForTerminal: () =>
          new Promise((resolve) => {
            finishCancel = resolve;
          }),
      },
    });
    const chaseId = await runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    bbo = { bid: new BigNumber("2000.1"), ask: new BigNumber("2000.3") };

    const tick = clock.tick();
    await Promise.resolve();
    runner.recordFillByCloid("0x00000000000000000000000000000001", {
      fillId: 1,
      size: "0.1",
      price: "2000",
      isSnapshot: false,
    });
    finishCancel?.({ remainingSize: "0.15" });
    await tick;

    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ size: "0.15" }));
    expect(runner.get(chaseId)).toMatchObject({
      remainingSize: "0.15",
      filledNotional: "200",
      currentLeg: { oid: 102 },
    });
  });

  it("终态先于 fill 投影到达时按权威剩余量重挂，迟到 fill 不重复扣量", async () => {
    const clock = manualClock();
    let bbo: ChaseBbo = { bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") };
    const submit = vi
      .fn<ChaseOrderSubmitter["submit"]>()
      .mockResolvedValueOnce({
        status: "accepted",
        cloid: "0x00000000000000000000000000000001",
        oid: 101,
      })
      .mockResolvedValueOnce({
        status: "accepted",
        cloid: "0x00000000000000000000000000000002",
        oid: 102,
      });
    const runner = new ChaseRunner({
      bbo: { read: () => bbo },
      clock,
      submitter: { submit },
      canceler: {
        cancelAndWaitForTerminal: vi.fn().mockResolvedValue({ remainingSize: "0.15" }),
      },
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
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ size: "0.15" }));

    runner.recordFillByCloid("0x00000000000000000000000000000001", {
      fillId: 1,
      size: "0.1",
      price: "2000",
      isSnapshot: false,
    });
    expect(runner.get(chaseId)).toMatchObject({
      remainingSize: "0.15",
      filledNotional: "200",
    });
  });

  it("HTTP ack 前先到的 fill 会暂存，cloid 建映射后立即入账", async () => {
    let finishSubmit:
      ((result: Awaited<ReturnType<ChaseOrderSubmitter["submit"]>>) => void) | undefined;
    const runner = new ChaseRunner({
      bbo: { read: () => ({ bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") }) },
      clock: manualClock(),
      submitter: {
        submit: () =>
          new Promise((resolve) => {
            finishSubmit = resolve;
          }),
      },
      canceler: {
        cancelAndWaitForTerminal: vi.fn().mockResolvedValue({ remainingSize: "0.15" }),
      },
    });

    const started = runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    runner.recordFillByCloid("0x00000000000000000000000000000001", {
      fillId: 1,
      size: "0.1",
      price: "2000",
      isSnapshot: false,
    });
    finishSubmit?.({
      status: "accepted",
      cloid: "0x00000000000000000000000000000001",
      oid: 101,
    });

    const chaseId = await started;
    expect(runner.get(chaseId)).toMatchObject({
      remainingSize: "0.15",
      filledNotional: "200",
    });
  });

  it("direct-filled ack 会补足 ack 前只到一部分的 fill 并正确完成", async () => {
    let finishSubmit:
      ((result: Awaited<ReturnType<ChaseOrderSubmitter["submit"]>>) => void) | undefined;
    const runner = new ChaseRunner({
      bbo: { read: () => ({ bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") }) },
      clock: manualClock(),
      submitter: {
        submit: () =>
          new Promise((resolve) => {
            finishSubmit = resolve;
          }),
      },
      canceler: {
        cancelAndWaitForTerminal: vi.fn().mockResolvedValue({ remainingSize: "0" }),
      },
    });

    const started = runner.start({
      market,
      side: "buy",
      size: "0.25",
      reduceOnly: false,
      boundaryPrice: null,
    });
    runner.recordFillByCloid("0x00000000000000000000000000000001", {
      fillId: 1,
      size: "0.1",
      price: "2000",
      isSnapshot: false,
    });
    finishSubmit?.({
      status: "filled",
      cloid: "0x00000000000000000000000000000001",
      size: "0.25",
      averagePrice: "2000",
    });

    const chaseId = await started;
    expect(runner.get(chaseId)).toMatchObject({
      status: "completed",
      remainingSize: "0",
      filledNotional: "500",
    });
  });

  it("direct-filled ack 小于首腿数量时失败且不发布无腿 active", async () => {
    const failureNotice = vi.fn();
    const runner = new ChaseRunner({
      bbo: { read: () => ({ bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") }) },
      clock: manualClock(),
      submitter: {
        submit: vi.fn().mockResolvedValue({
          status: "filled",
          cloid: "0x00000000000000000000000000000001",
          size: "0.1",
          averagePrice: "2000",
        }),
      },
      canceler: {
        cancelAndWaitForTerminal: vi.fn().mockResolvedValue({ remainingSize: "0" }),
      },
    });
    runner.subscribeFailures(failureNotice);

    await expect(
      runner.start({
        market,
        side: "buy",
        size: "0.25",
        reduceOnly: false,
        boundaryPrice: null,
      }),
    ).rejects.toThrow("smaller than the requested size");

    expect(runner.sessionsSnapshot()).toEqual([]);
    expect(failureNotice).toHaveBeenCalledOnce();
  });
});
