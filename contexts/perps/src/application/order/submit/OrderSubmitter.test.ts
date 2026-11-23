import { describe, expect, it, vi } from "vitest";

import { asAddress, type Cloid, type CloidGenerator } from "@sigla/shared-kernel";

import { OrderSession } from "../../../domain/entities/OrderSession";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { PlaceOrderVars } from "../../../domain/value-objects/orderIntent";
import type { OrderRecoveryRateBudget } from "./OrderRecoveryRateBudget";
import {
  OrderSubmitter,
  OrderWriteError,
  type DirectSubmissionResult,
  type OrderAuthority,
  type OrderRecoveryScheduler,
  type OrderStatusReader,
  type OrderSubmissionWriter,
  type PreparedOrderSubmission,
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

function cloidAt(index: number): Cloid {
  return `0x${index.toString(16).padStart(32, "0")}` as Cloid;
}

function makeSession(count = 20): OrderSession {
  let index = 1;
  const cloidGen: CloidGenerator = {
    next: () => {
      const cloid = cloidAt(index);
      index = index === count ? 1 : index + 1;
      return cloid;
    },
  };
  return new OrderSession({ cloidGen });
}

const limitVars: PlaceOrderVars = {
  kind: "limit",
  market,
  side: "buy",
  size: "0.01",
  price: "1000",
  tif: "Gtc",
};

const marketVars: PlaceOrderVars = {
  kind: "market",
  market,
  side: "buy",
  size: "0.01",
  slippageBps: 100,
  mid: "1000",
};

const triggerVars: PlaceOrderVars = {
  kind: "trigger",
  market,
  side: "buy",
  size: "0.01",
  triggerPrice: "1100",
  limitPrice: "1110",
  isMarket: false,
  tpsl: "sl",
  reduceOnly: true,
};

function makeSubmitter(input: {
  readonly session?: OrderSession;
  readonly write: (submission: PreparedOrderSubmission) => Promise<DirectSubmissionResult>;
  readonly read?: (cloid: Cloid) => Promise<OrderAuthority>;
  readonly queryScheduleMs?: ReadonlyArray<number>;
  readonly maxConcurrency?: number;
  readonly deadlineMs?: number;
  readonly queryWeight?: number;
  readonly scheduler?: OrderRecoveryScheduler;
  readonly rateBudget?: OrderRecoveryRateBudget;
}) {
  let nowMs = 0;
  const session = input.session ?? makeSession();
  const writer: OrderSubmissionWriter = {
    write: vi.fn(input.write),
    signerAddress: async () => SIGNER,
  };
  const defaultRead: OrderStatusReader["read"] = async () => ({ status: "unknownOid" });
  const statusReader: OrderStatusReader = {
    read: vi.fn(input.read ?? defaultRead),
  };
  const scheduler: OrderRecoveryScheduler = input.scheduler ?? {
    now: () => nowMs,
    wait: vi.fn(async (delayMs) => {
      nowMs += delayMs;
    }),
    async runBeforeDeadline<T>(deadlineAtMs: number, operation: () => Promise<T>) {
      if (nowMs >= deadlineAtMs) return { status: "deadline" };
      return { status: "completed", value: await operation() };
    },
  };
  const rateBudget: OrderRecoveryRateBudget = input.rateBudget ?? {
    tryConsume: vi.fn(() => true),
  };
  return {
    session,
    writer,
    statusReader,
    scheduler,
    submitter: new OrderSubmitter({
      session,
      writer,
      statusReader,
      scheduler,
      rateBudget,
      recovery: {
        queryScheduleMs: input.queryScheduleMs ?? [0, 100, 250],
        maxConcurrency: input.maxConcurrency ?? 2,
        deadlineMs: input.deadlineMs ?? 3_000,
        queryWeight: input.queryWeight ?? 2,
      },
    }),
  };
}

describe("OrderSubmitter", () => {
  it("direct resting/filled ack 归 accepted，writer 在一次确认中只调用一次", async () => {
    const cases: ReadonlyArray<
      readonly [PlaceOrderVars, DirectSubmissionResult, "open" | "filled"]
    > = [
      [limitVars, { action: "order", results: [{ status: "resting", oid: 41 }] }, "open"],
      [
        marketVars,
        {
          action: "order",
          results: [{ status: "filled", oid: 42, totalSz: "0.01", avgPx: "1000" }],
        },
        "filled",
      ],
    ];
    for (const [vars, direct, expectedSessionStatus] of cases) {
      const { submitter, writer, session } = makeSubmitter({ write: async () => direct });
      const outcome = await submitter.submit(vars);
      expect(outcome).toMatchObject({ status: "accepted", acceptance: "all" });
      expect(writer.write).toHaveBeenCalledTimes(1);
      expect(session.get(cloidAt(1))?.status).toBe(expectedSessionStatus);
    }
  });

  it("直接 waitingForTrigger 归 accepted，不等待触发成交", async () => {
    const { submitter, session } = makeSubmitter({
      write: async () => ({ action: "order", results: [{ status: "accepted" }] }),
    });
    const outcome = await submitter.submit(triggerVars);
    expect(outcome).toMatchObject({ status: "accepted", acceptance: "all" });
    expect(session.get(cloidAt(1))?.status).toBe("accepted");
  });

  it.each(["open", "triggered", "canceled"] as const)(
    "trigger transport ambiguity 恢复为 %s 时归 accepted 且不重放",
    async (orderStatus) => {
      const { submitter, writer, statusReader } = makeSubmitter({
        write: async () => {
          throw new OrderWriteError("ambiguous", "timeout");
        },
        read: async () => ({ status: "existing", orderStatus, oid: 71 }),
        queryScheduleMs: [0],
      });
      await expect(submitter.submit(triggerVars)).resolves.toMatchObject({
        status: "accepted",
        acceptance: "all",
      });
      expect(writer.write).toHaveBeenCalledTimes(1);
      expect(statusReader.read).toHaveBeenCalledWith(cloidAt(1));
    },
  );

  it.each([
    ["权威拒绝", { status: "rejected", orderStatus: "badTriggerPxRejected" }, "rejected"],
    ["持续未找到", { status: "unknownOid" }, "unknown"],
  ] as const)(
    "trigger transport ambiguity：%s 归 %s 且不重放",
    async (_label, authority, status) => {
      const { submitter, writer, statusReader } = makeSubmitter({
        write: async () => {
          throw new OrderWriteError("ambiguous", "timeout");
        },
        read: async () => authority,
        queryScheduleMs: [0],
      });
      await expect(submitter.submit(triggerVars)).resolves.toMatchObject({ status });
      expect(writer.write).toHaveBeenCalledTimes(1);
      expect(statusReader.read).toHaveBeenCalledWith(cloidAt(1));
    },
  );

  it("协议 error 明确归 rejected 并保留原拒绝原因", async () => {
    const { submitter, statusReader, session } = makeSubmitter({
      write: async () => ({
        action: "order",
        results: [{ status: "rejected", reason: "Insufficient margin" }],
      }),
    });
    const outcome = await submitter.submit(limitVars);
    expect(outcome).toMatchObject({ status: "rejected", reason: "Insufficient margin" });
    expect(statusReader.read).not.toHaveBeenCalled();
    expect(session.get(cloidAt(1))?.status).toBe("rejected");
  });

  it("transport ambiguity 只查询原 cloid：unknownOid 后恢复 open，绝不二次 placement", async () => {
    let readCount = 0;
    const phases: string[] = [];
    const { submitter, writer, statusReader, scheduler, session } = makeSubmitter({
      write: async () => {
        throw new OrderWriteError("ambiguous", "timeout");
      },
      read: async (cloid) => {
        expect(cloid).toBe(cloidAt(1));
        readCount += 1;
        return readCount === 1
          ? { status: "unknownOid" }
          : { status: "existing", orderStatus: "open", oid: 77 };
      },
    });
    const outcome = await submitter.submit(limitVars, (phase) => phases.push(phase));
    expect(outcome).toMatchObject({ status: "accepted", acceptance: "all" });
    expect(writer.write).toHaveBeenCalledTimes(1);
    expect(statusReader.read).toHaveBeenCalledTimes(2);
    expect(scheduler.wait).toHaveBeenCalledTimes(1);
    expect(phases).toEqual(["confirming", "reconciling"]);
    expect(session.get(cloidAt(1))).toMatchObject({ status: "open", oid: 77 });
  });

  it("status-reader failure 与持续 unknownOid 在有界调度后归 unknown", async () => {
    let readCount = 0;
    const { submitter, writer, statusReader, scheduler, session } = makeSubmitter({
      write: async () => {
        throw new OrderWriteError("ambiguous", "network down");
      },
      read: async () => {
        readCount += 1;
        if (readCount === 1) throw new Error("info unavailable");
        return { status: "unknownOid" };
      },
      queryScheduleMs: [0, 100, 250],
    });
    const outcome = await submitter.submit(limitVars);
    expect(outcome).toMatchObject({ status: "unknown" });
    expect(writer.write).toHaveBeenCalledTimes(1);
    expect(statusReader.read).toHaveBeenCalledTimes(3);
    expect(scheduler.wait).toHaveBeenCalledTimes(2);
    expect(session.get(cloidAt(1))?.status).toBe("unknown");
  });

  it("未知 writer 异常向上抛出，不伪装成 ambiguous outcome", async () => {
    const failure = new Error("writer contract violation");
    const { submitter, statusReader } = makeSubmitter({
      write: async () => {
        throw failure;
      },
    });

    await expect(submitter.submit(limitVars)).rejects.toBe(failure);
    expect(statusReader.read).not.toHaveBeenCalled();
  });

  it("明确 pre-dispatch failure 可安全归 rejected，不做 status query", async () => {
    const { submitter, statusReader } = makeSubmitter({
      write: async () => {
        throw new OrderWriteError("preDispatch", "invalid local signature");
      },
    });
    const outcome = await submitter.submit(limitVars);
    expect(outcome).toMatchObject({ status: "rejected", reason: "invalid local signature" });
    expect(statusReader.read).not.toHaveBeenCalled();
  });

  it("服务端明确拒单与 pre-dispatch 保持不同的 requestSent 事实", async () => {
    const { submitter, statusReader } = makeSubmitter({
      write: async () => {
        throw new OrderWriteError("rejected", "HTTP 429 Too Many Requests");
      },
    });

    const outcome = await submitter.submit(limitVars);

    expect(outcome).toMatchObject({
      status: "rejected",
      attempts: [expect.objectContaining({ orderStatus: "writeRejected" })],
    });
    expect(statusReader.read).not.toHaveBeenCalled();
  });

  it("attached 混合 accepted/rejected 是 partial 终结结果，不暴露整组 retry", async () => {
    const { submitter, writer } = makeSubmitter({
      write: async () => ({
        action: "order",
        results: [
          { status: "resting", oid: 10 },
          { status: "accepted" },
          { status: "rejected", reason: "bad trigger" },
        ],
      }),
    });
    const outcome = await submitter.submit({
      ...limitVars,
      attachedTpsl: [
        { kind: "tp", triggerPrice: "1200", limitPrice: "1190", isMarket: true },
        { kind: "sl", triggerPrice: "900", limitPrice: "890", isMarket: true },
      ],
    });
    expect(outcome).toMatchObject({ status: "accepted", acceptance: "partial" });
    expect(outcome.attempts.map((attempt) => attempt.status)).toEqual([
      "accepted",
      "accepted",
      "rejected",
    ]);
    expect(writer.write).toHaveBeenCalledTimes(1);
  });

  it("attached 含 unresolved leg 时进入 unknown，即使其它腿已受理", async () => {
    const { submitter } = makeSubmitter({
      write: async () => ({
        action: "order",
        results: [{ status: "resting", oid: 10 }, { status: "accepted" }, undefined],
      }),
      read: async () => ({ status: "unknownOid" }),
      queryScheduleMs: [0],
    });
    const outcome = await submitter.submit({
      ...limitVars,
      attachedTpsl: [
        { kind: "tp", triggerPrice: "1200", limitPrice: "1190", isMarket: true },
        { kind: "sl", triggerPrice: "900", limitPrice: "890", isMarket: true },
      ],
    });
    expect(outcome.status).toBe("unknown");
    expect(outcome.attempts.map((attempt) => attempt.status)).toEqual([
      "accepted",
      "accepted",
      "unknown",
    ]);
  });

  it("attached transport ambiguity 逐腿只查询原 cloid，mixed unresolved 时不重放", async () => {
    const queried: Cloid[] = [];
    const { submitter, writer } = makeSubmitter({
      write: async () => {
        throw new OrderWriteError("ambiguous", "timeout");
      },
      read: async (cloid) => {
        queried.push(cloid);
        if (cloid === cloidAt(1)) return { status: "existing", orderStatus: "open", oid: 81 };
        if (cloid === cloidAt(2))
          return { status: "rejected", orderStatus: "badTriggerPxRejected" };
        return { status: "unknownOid" };
      },
      queryScheduleMs: [0],
    });
    const outcome = await submitter.submit({
      ...limitVars,
      attachedTpsl: [
        { kind: "tp", triggerPrice: "1200", limitPrice: "1190", isMarket: true },
        { kind: "sl", triggerPrice: "900", limitPrice: "890", isMarket: true },
      ],
    });
    expect(outcome.status).toBe("unknown");
    expect(queried).toEqual([cloidAt(1), cloidAt(2), cloidAt(3)]);
    expect(writer.write).toHaveBeenCalledTimes(1);
  });

  it("attached 全部明确拒绝时才返回 rejected 并允许用户修正后重提", async () => {
    const { submitter } = makeSubmitter({
      write: async () => ({
        action: "order",
        results: [
          { status: "rejected", reason: "parent rejected" },
          { status: "rejected", reason: "tp rejected" },
          { status: "rejected", reason: "sl rejected" },
        ],
      }),
    });
    const outcome = await submitter.submit({
      ...limitVars,
      attachedTpsl: [
        { kind: "tp", triggerPrice: "1200", limitPrice: "1190", isMarket: true },
        { kind: "sl", triggerPrice: "900", limitPrice: "890", isMarket: true },
      ],
    });
    expect(outcome).toMatchObject({ status: "rejected", reason: "parent rejected" });
    expect(outcome.attempts.every((attempt) => attempt.status === "rejected")).toBe(true);
  });

  it("normalTpsl 父单被拒、HL 只回 1 条 error status ⇒ 子单随父单 rejected，不 recover", async () => {
    const phases: string[] = [];
    const { submitter, statusReader, session } = makeSubmitter({
      write: async () => ({
        action: "order",
        results: [
          {
            status: "rejected",
            reason: "Order could not immediately match against any resting orders.",
          },
          undefined,
          undefined,
        ],
      }),
    });
    const outcome = await submitter.submit(
      {
        ...limitVars,
        attachedTpsl: [
          { kind: "tp", triggerPrice: "1200", limitPrice: "1190", isMarket: true },
          { kind: "sl", triggerPrice: "900", limitPrice: "890", isMarket: true },
        ],
      },
      (phase) => phases.push(phase),
    );
    expect(outcome).toMatchObject({
      status: "rejected",
      reason: "Order could not immediately match against any resting orders.",
    });
    expect(outcome.attempts.map((attempt) => attempt.status)).toEqual([
      "rejected",
      "rejected",
      "rejected",
    ]);
    expect(statusReader.read).not.toHaveBeenCalled();
    expect(phases).not.toContain("reconciling");
    for (const index of [1, 2, 3]) {
      expect(session.get(cloidAt(index))?.status).toBe("rejected");
    }
  });

  it("normalTpsl 父单非 rejected 而子单缺 status 仍走 recover（畸形回包不放宽未知态）", async () => {
    const { submitter, statusReader } = makeSubmitter({
      write: async () => ({
        action: "order",
        results: [{ status: "resting", oid: 41 }, undefined, undefined],
      }),
      queryScheduleMs: [0],
    });
    const outcome = await submitter.submit({
      ...limitVars,
      attachedTpsl: [
        { kind: "tp", triggerPrice: "1200", limitPrice: "1190", isMarket: true },
        { kind: "sl", triggerPrice: "900", limitPrice: "890", isMarket: true },
      ],
    });
    expect(outcome.status).toBe("unknown");
    expect(statusReader.read).toHaveBeenCalled();
  });

  it("Scale recovery 遵守查询并发上限，所有 child 都只用原 cloid", async () => {
    let active = 0;
    let observedMax = 0;
    const queried: Cloid[] = [];
    const { submitter, writer } = makeSubmitter({
      write: async () => {
        throw new OrderWriteError("ambiguous", "timeout");
      },
      read: async (cloid) => {
        queried.push(cloid);
        active += 1;
        observedMax = Math.max(observedMax, active);
        await new Promise((resolve) => setTimeout(resolve, 0));
        active -= 1;
        return {
          status: "existing",
          orderStatus: "open",
          oid: Number.parseInt(cloid.slice(-2), 16),
        };
      },
      queryScheduleMs: [0],
      maxConcurrency: 2,
    });
    const outcome = await submitter.submit({
      kind: "scale",
      market,
      side: "buy",
      size: "0.05",
      totalOrders: "5",
      startPrice: "1000",
      endPrice: "1200",
      sizeSkew: "1",
      tif: "Gtc",
    });
    expect(outcome).toMatchObject({ status: "accepted", acceptance: "all" });
    expect(writer.write).toHaveBeenCalledTimes(1);
    expect(observedMax).toBe(2);
    expect(queried).toEqual([cloidAt(1), cloidAt(2), cloidAt(3), cloidAt(4), cloidAt(5)]);
  });

  it("Scale unresolved children 在有界 policy 耗尽后停止查询并归 unknown", async () => {
    const { submitter, writer, statusReader, scheduler } = makeSubmitter({
      write: async () => {
        throw new OrderWriteError("ambiguous", "timeout");
      },
      read: async () => ({ status: "unknownOid" }),
      queryScheduleMs: [0, 100],
      maxConcurrency: 1,
    });
    const outcome = await submitter.submit({
      kind: "scale",
      market,
      side: "buy",
      size: "0.05",
      totalOrders: "5",
      startPrice: "1000",
      endPrice: "1200",
      sizeSkew: "1",
      tif: "Gtc",
    });

    expect(outcome).toMatchObject({ status: "unknown" });
    expect(writer.write).toHaveBeenCalledTimes(1);
    expect(scheduler.wait).toHaveBeenCalledTimes(1);
    expect(statusReader.read).toHaveBeenCalledTimes(10);
  });

  it.each([
    {
      label: "全拒绝",
      results: [
        { status: "rejected", reason: "r1" },
        { status: "rejected", reason: "r2" },
      ],
      expected: { status: "rejected" },
    },
    {
      label: "部分受理",
      results: [
        { status: "resting", oid: 1 },
        { status: "rejected", reason: "r2" },
      ],
      expected: { status: "accepted", acceptance: "partial" },
    },
    {
      label: "含 unresolved child",
      results: [{ status: "resting", oid: 1 }, undefined],
      expected: { status: "unknown" },
    },
  ] as const)("Scale 聚合覆盖 $label", async ({ results, expected }) => {
    const { submitter, writer } = makeSubmitter({
      write: async () => ({ action: "order", results }),
      read: async () => ({ status: "unknownOid" }),
      queryScheduleMs: [0],
    });
    const outcome = await submitter.submit({
      kind: "scale",
      market,
      side: "buy",
      size: "0.02",
      totalOrders: "2",
      startPrice: "1000",
      endPrice: "1100",
      sizeSkew: "1",
      tif: "Gtc",
    });
    expect(outcome).toMatchObject(expected);
    expect(writer.write).toHaveBeenCalledTimes(1);
  });

  it("Scale 部分子单被 MinTradeNtl 拒绝 → 整体 rejected 并保留原因", async () => {
    const { submitter } = makeSubmitter({
      write: async () => ({
        action: "order",
        results: [
          { status: "resting", oid: 1 },
          { status: "rejected", reason: "Order must have minimum value of $10." },
        ],
      }),
      read: async () => ({ status: "unknownOid" }),
      queryScheduleMs: [0],
    });

    const outcome = await submitter.submit({
      kind: "scale",
      market,
      side: "buy",
      size: "0.02",
      totalOrders: "2",
      startPrice: "1000",
      endPrice: "1100",
      sizeSkew: "1",
      tif: "Gtc",
    });

    expect(outcome).toMatchObject({
      status: "rejected",
      reason: "Order must have minimum value of $10.",
    });
  });

  it("TWAP direct running 归 accepted；ambiguous 不查 cloid、不重发，安全归 unknown", async () => {
    const twapVars: PlaceOrderVars = {
      kind: "twap",
      market,
      side: "buy",
      size: "0.01",
      minutes: 5,
      randomize: false,
    };
    const direct = makeSubmitter({
      write: async () => ({ action: "twap", twapId: 99 }),
    });
    await expect(direct.submitter.submit(twapVars)).resolves.toMatchObject({
      status: "accepted",
      twapId: 99,
    });

    const rejected = makeSubmitter({
      write: async () => {
        throw new OrderWriteError("rejected", "TWAP rejected");
      },
    });
    await expect(rejected.submitter.submit(twapVars)).resolves.toMatchObject({
      status: "rejected",
      reason: "TWAP rejected",
    });
    expect(rejected.statusReader.read).not.toHaveBeenCalled();

    const ambiguous = makeSubmitter({
      write: async () => {
        throw new OrderWriteError("ambiguous", "timeout");
      },
    });
    await expect(ambiguous.submitter.submit(twapVars)).resolves.toEqual({
      status: "unknown",
      attempts: [],
    });
    expect(ambiguous.writer.write).toHaveBeenCalledTimes(1);
    expect(ambiguous.statusReader.read).not.toHaveBeenCalled();
  });
});
