import { afterEach, describe, expect, it, vi } from "vitest";

import { asAddress, type Cloid, type CloidGenerator } from "@sigla/shared-kernel";

import { OrderSession } from "../../../domain/entities/OrderSession";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { PlaceOrderVars } from "../../../domain/value-objects/orderIntent";
import { systemOrderRecoveryScheduler } from "../../../infrastructure/SystemOrderRecoveryScheduler";
import { SlidingWindowOrderRecoveryRateBudget } from "./OrderRecoveryRateBudget";
import {
  OrderSubmitter,
  OrderWriteError,
  type OrderAuthority,
  type OrderRecoveryScheduler,
  type OrderStatusReader,
  type OrderSubmissionWriter,
} from "./OrderSubmitter";

const SIGNER = asAddress("0x2222222222222222222222222222222222222222");

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const scaleVars: PlaceOrderVars = {
  kind: "scale",
  market,
  side: "buy",
  size: "0.05",
  totalOrders: "5",
  startPrice: "1000",
  endPrice: "1200",
  sizeSkew: "1",
  tif: "Gtc",
};

function makeSession(): OrderSession {
  let index = 1;
  const cloidGen: CloidGenerator = {
    next: () => {
      const cloid = `0x${index.toString(16).padStart(32, "0")}` as Cloid;
      index += 1;
      return cloid;
    },
  };
  return new OrderSession({ cloidGen });
}

function makeSubmitter(input: {
  readonly read: (cloid: Cloid) => Promise<OrderAuthority>;
  readonly scheduler: OrderRecoveryScheduler;
  readonly rateBudget: SlidingWindowOrderRecoveryRateBudget;
  readonly queryScheduleMs: ReadonlyArray<number>;
  readonly deadlineMs: number;
}) {
  const writer: OrderSubmissionWriter = {
    write: vi.fn(async () => {
      throw new OrderWriteError("ambiguous", "timeout");
    }),
    signerAddress: async () => SIGNER,
  };
  const statusReader: OrderStatusReader = { read: vi.fn(input.read) };
  return {
    writer,
    statusReader,
    submitter: new OrderSubmitter({
      session: makeSession(),
      writer,
      statusReader,
      scheduler: input.scheduler,
      rateBudget: input.rateBudget,
      recovery: {
        queryScheduleMs: input.queryScheduleMs,
        maxConcurrency: 2,
        deadlineMs: input.deadlineMs,
        queryWeight: 2,
      },
    }),
  };
}

describe("OrderSubmitter Scale recovery guards", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("跨轮次共享 rate-weight 预算，耗尽后保持 unknown", async () => {
    let nowMs = 0;
    const scheduler: OrderRecoveryScheduler = {
      now: () => nowMs,
      wait: async (delayMs) => {
        nowMs += delayMs;
      },
      runBeforeDeadline: async (_deadlineAtMs, operation) => ({
        status: "completed",
        value: await operation(),
      }),
    };
    const { submitter, writer, statusReader } = makeSubmitter({
      read: async () => ({ status: "unknownOid" }),
      scheduler,
      rateBudget: new SlidingWindowOrderRecoveryRateBudget({
        maxWeight: 12,
        windowMs: 60_000,
      }),
      queryScheduleMs: [0, 100],
      deadlineMs: 3_000,
    });

    await expect(submitter.submit(scaleVars)).resolves.toMatchObject({ status: "unknown" });
    expect(writer.write).toHaveBeenCalledTimes(1);
    expect(statusReader.read).toHaveBeenCalledTimes(6);
  });

  it("child status read 永不 settle 时由总 deadline 终止且不重放", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const { submitter, writer, statusReader } = makeSubmitter({
      read: () => new Promise<OrderAuthority>(() => undefined),
      scheduler: systemOrderRecoveryScheduler,
      rateBudget: new SlidingWindowOrderRecoveryRateBudget({
        maxWeight: 120,
        windowMs: 60_000,
      }),
      queryScheduleMs: [0],
      deadlineMs: 250,
    });

    const outcomePromise = submitter.submit(scaleVars);
    await vi.runAllTimersAsync();

    await expect(outcomePromise).resolves.toMatchObject({ status: "unknown" });
    expect(writer.write).toHaveBeenCalledTimes(1);
    expect(statusReader.read).toHaveBeenCalledTimes(2);
  });
});

describe("OrderSubmitter.reconcile — 结果不明后的补查（ADR-0204）", () => {
  const marketVars: PlaceOrderVars = {
    kind: "market",
    market,
    side: "buy",
    size: "0.01",
    slippageBps: 800,
    mid: "2000",
  };
  const instantScheduler = (): OrderRecoveryScheduler => {
    let nowMs = 0;
    return {
      now: () => nowMs,
      wait: async (delayMs) => {
        nowMs += delayMs;
      },
      runBeforeDeadline: async (_deadlineAtMs, operation) => ({
        status: "completed",
        value: await operation(),
      }),
    };
  };

  it("首轮查不到、补查查到挂单 ⇒ accepted；仍查不到 ⇒ 仍 unknown", async () => {
    let authority: OrderAuthority = { status: "unknownOid" };
    const { submitter, writer } = makeSubmitter({
      read: async () => authority,
      scheduler: instantScheduler(),
      rateBudget: new SlidingWindowOrderRecoveryRateBudget({ maxWeight: 120, windowMs: 60_000 }),
      queryScheduleMs: [0],
      deadlineMs: 3_000,
    });

    const first = await submitter.submit(marketVars);
    if (first.status !== "unknown") throw new Error("expected unknown");
    await expect(submitter.reconcile(first)).resolves.toMatchObject({ status: "unknown" });

    authority = { status: "existing", orderStatus: "open", oid: 42 };
    await expect(submitter.reconcile(first)).resolves.toMatchObject({
      status: "accepted",
      attempts: [{ status: "accepted", orderStatus: "open", oid: 42 }],
    });
    expect(writer.write).toHaveBeenCalledTimes(1);
  });

  it("无订单身份（twap / trailingStop 的 unknown）⇒ 原样返回，不查", async () => {
    const { submitter, statusReader } = makeSubmitter({
      read: async () => ({ status: "unknownOid" }),
      scheduler: instantScheduler(),
      rateBudget: new SlidingWindowOrderRecoveryRateBudget({ maxWeight: 120, windowMs: 60_000 }),
      queryScheduleMs: [0],
      deadlineMs: 3_000,
    });
    const unknown = { status: "unknown", attempts: [] } as const;

    await expect(submitter.reconcile(unknown)).resolves.toBe(unknown);
    expect(statusReader.read).not.toHaveBeenCalled();
  });
});
