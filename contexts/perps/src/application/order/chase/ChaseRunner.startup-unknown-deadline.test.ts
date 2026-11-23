import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import {
  ChaseRunner,
  type ChaseClock,
  type ChaseOrderSubmitter,
  type ChaseUnknownResolver,
} from "./ChaseRunner";

/**
 * SIGLA-1319：首腿 unknown 时 startup 要有界终态——`/exchange` 阻断 / 429 期间不能再卡死在
 * `Starting chase order…`。覆盖三条路：协议保证（`expiresAtMs`）到期判死、过期前权威转 open
 * 正常激活、没有协议保证时墙钟兜底 + 晚到落地看守撤单。
 */

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

const START_AT = 1_787_000_100_000;
const unknownCloid = "0x00000000000000000000000000000001" as const;

function advanceableClock(): ChaseClock & { tick(): Promise<void>; advance(ms: number): void } {
  let now = START_AT;
  let callback: (() => Promise<void>) | undefined;
  return {
    now: () => now,
    every: (_interval, next) => {
      callback = next;
      return () => {
        callback = undefined;
      };
    },
    tick: async () => callback?.(),
    advance: (ms: number) => {
      now += ms;
    },
  };
}

function runnerWith(submit: ChaseOrderSubmitter["submit"], unknownResolver: ChaseUnknownResolver) {
  const clock = advanceableClock();
  const bbo = { bid: new BigNumber("1999.9"), ask: new BigNumber("2000.1") };
  const cancel = vi.fn().mockResolvedValue({ remainingSize: "0" });
  const runner = new ChaseRunner({
    bbo: { read: () => bbo },
    clock,
    submitter: { submit },
    canceler: { cancelAndWaitForTerminal: cancel },
    unknownResolver,
  });
  return { runner, clock, cancel };
}

function flushAttempt(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function startInput() {
  return {
    market,
    side: "buy" as const,
    size: "0.25",
    reduceOnly: false,
    boundaryPrice: null,
  };
}

describe("ChaseRunner 启动 unknown 腿的有界终态（SIGLA-1319）", () => {
  it("过了 expiresAfter 权威仍是 unknownOid：start() reject，不建会话、不留孤儿看守", async () => {
    const submit = vi.fn<ChaseOrderSubmitter["submit"]>().mockResolvedValue({
      status: "unknown",
      cloid: unknownCloid,
      expiresAtMs: START_AT + 15_000,
    });
    const resolve = vi
      .fn<ChaseUnknownResolver["resolve"]>()
      .mockResolvedValue({ status: "unknown" });
    const { runner, clock, cancel } = runnerWith(submit, { resolve });

    const start = runner.start(startInput());
    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
    await flushAttempt();

    // 过期前：仍在等待，不判死。
    clock.advance(14_000);
    await clock.tick();
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(runner.sessionsSnapshot()).toEqual([]);

    // 过期后：下一次 tick 判死——协议保证在手，可安全判死不留孤儿。
    clock.advance(2_000);
    await clock.tick();

    await expect(start).rejects.toThrow("Chase order could not be placed. Please try again.");
    expect(runner.sessionsSnapshot()).toEqual([]);
    expect(cancel).not.toHaveBeenCalled();

    // 不留孤儿看守——之后再 tick 不会再查这颗 cloid。
    const callsAfterFail = resolve.mock.calls.length;
    await clock.tick();
    expect(resolve).toHaveBeenCalledTimes(callsAfterFail);
  });

  it("过期前权威转为 open：正常激活，不判死", async () => {
    const submit = vi.fn<ChaseOrderSubmitter["submit"]>().mockResolvedValue({
      status: "unknown",
      cloid: unknownCloid,
      expiresAtMs: START_AT + 15_000,
    });
    const resolve = vi
      .fn<ChaseUnknownResolver["resolve"]>()
      .mockResolvedValueOnce({ status: "unknown" })
      .mockResolvedValueOnce({ status: "open", oid: 101 });
    const { runner, clock } = runnerWith(submit, { resolve });

    const start = runner.start(startInput());
    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
    await flushAttempt();

    clock.advance(5_000);
    await clock.tick();
    clock.advance(5_000);
    await clock.tick();

    const chaseId = await start;
    expect(runner.get(chaseId)).toMatchObject({ status: "active", currentLeg: { oid: 101 } });
  });

  it("没有 expiresAfter：墙钟兜底到期以「无法确认」结束，晚到落地会被撤，不建会话", async () => {
    const submit = vi.fn<ChaseOrderSubmitter["submit"]>().mockResolvedValue({
      status: "unknown",
      cloid: unknownCloid,
    });
    const resolve = vi
      .fn<ChaseUnknownResolver["resolve"]>()
      .mockResolvedValue({ status: "unknown" });
    const { runner, clock, cancel } = runnerWith(submit, { resolve });

    const start = runner.start(startInput());
    await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
    await flushAttempt();

    // 墙钟兜底（20s）未到：仍在等待。
    clock.advance(19_000);
    await clock.tick();
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(runner.sessionsSnapshot()).toEqual([]);

    // 墙钟兜底到期：没有协议保证，只能以「无法确认」结束——不是硬失败，但 start() 仍 reject
    // 让确认框解锁；cloid 转入孤儿看守，不建会话。
    clock.advance(2_000);
    await clock.tick();

    await expect(start).rejects.toThrow(
      "Chase order could not be confirmed. Check Open Orders for its final state.",
    );
    expect(runner.sessionsSnapshot()).toEqual([]);
    expect(cancel).not.toHaveBeenCalled();

    // 晚到落地：下一次权威查到它已经挂上簿，立即撤掉，不留无人管理的挂单。
    resolve.mockResolvedValueOnce({ status: "open", oid: 202 });
    await clock.tick();

    expect(cancel).toHaveBeenCalledWith(market, {
      cloid: unknownCloid,
      oid: 202,
      price: expect.any(String),
      size: "0.25",
    });
    expect(runner.sessionsSnapshot()).toEqual([]);
  });
});
