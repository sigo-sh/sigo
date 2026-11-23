import { describe, expect, it, vi } from "vitest";

import { UnresolvedWriteAttempts } from "@sigla/account/testing";
import { L1ActionError, type Address } from "@sigla/shared-kernel";

import {
  OUTCOME_MIN_NOTIONAL,
  OUTCOME_SZ_DECIMALS,
  OutcomeMarket,
} from "../../domain/entities/OutcomeMarket";
import type { PlaceOutcomeOrderResult } from "../../infrastructure/OutcomeExchangeRepository";
import { createOutcomeOrderExecutor } from "./executeOutcomeOrderTicket";
import { resolveOutcomeMarketPrice } from "./OutcomeOrderAssessment";
import { outcomeTicketWriteTarget } from "./outcomeUnresolvedAttempt";
import type { OutcomeOrderAuthorityReader } from "./recoverOutcomeOrder";

const market = new OutcomeMarket({
  outcomeId: 7003,
  name: "Akami",
  questionName: "Q",
  quoteToken: "USDH",
  szDecimals: OUTCOME_SZ_DECIMALS,
  minNotional: OUTCOME_MIN_NOTIONAL,
});

const cloid = "0x00000000000000000000000000000001" as const;
const AGENT = "0x1111111111111111111111111111111111111111" as Address;
const online = () => true;

/** 回执断言：只比 status / code / params（tone 由分类器测试兜）。 */
const receipt = (status: string, code: string, params: Record<string, string> = {}) => ({
  status,
  code,
  params,
});
const UNKNOWN = receipt("unknown", "unknown");

/** fake repo：提交回执按用例给。 */
function fakeRepo(submitted: PlaceOutcomeOrderResult = { cloid, status: "resting", oid: 1 }) {
  return {
    submitOrder: vi.fn().mockResolvedValue(submitted),
    resolveOrderAuthority: vi.fn(),
    signerAddress: vi.fn().mockResolvedValue(AGENT),
  };
}

function executeWith(
  repo: ReturnType<typeof fakeRepo> | undefined,
  vars: Parameters<ReturnType<typeof createOutcomeOrderExecutor>["execute"]>[0],
  readAuthority: OutcomeOrderAuthorityReader | undefined,
) {
  return createOutcomeOrderExecutor({ repo, readAuthority, market, isOnline: online }).execute(
    vars,
  );
}

describe("createOutcomeOrderExecutor · execute", () => {
  it("market 单按滑点换算限价并以 FrontendMarket 提交", async () => {
    const repo = fakeRepo({ cloid, status: "filled" });

    await executeWith(
      repo,
      {
        kind: "market",
        market,
        side: "buy",
        outcomeSide: "no",
        size: "30",
        mid: "0.5",
        slippageBps: 800,
      },
      vi.fn(),
    );

    expect(repo.submitOrder).toHaveBeenCalledWith(market, {
      side: "buy",
      outcomeSide: "no",
      size: "30",
      price: resolveOutcomeMarketPrice(market, "0.5", "buy", 800),
      tif: "FrontendMarket",
    });
  });

  it("limit 单透传价格与 TIF", async () => {
    const repo = fakeRepo({ cloid, status: "resting" });

    await executeWith(
      repo,
      {
        kind: "limit",
        market,
        side: "sell",
        outcomeSide: "yes",
        size: "30",
        price: "0.5",
        tif: "Alo",
      },
      vi.fn(),
    );

    expect(repo.submitOrder).toHaveBeenCalledWith(market, {
      side: "sell",
      outcomeSide: "yes",
      size: "30",
      price: "0.5",
      tif: "Alo",
    });
  });

  it("写口未就绪 → notSent 回执", async () => {
    const outcome = await executeWith(
      undefined,
      {
        kind: "limit",
        market,
        side: "sell",
        outcomeSide: "yes",
        size: "30",
        price: "0.5",
        tif: "Gtc",
      },
      vi.fn(),
    );

    expect(outcome).toMatchObject(receipt("notSent", "notSent"));
  });

  const sellLimit = {
    kind: "limit",
    market,
    side: "sell",
    outcomeSide: "yes",
    size: "30",
    price: "0.5",
    tif: "Gtc",
  } as const;

  it("离线 → notSent / offline，不调写口（ADR-0187 决策 5）", async () => {
    const repo = fakeRepo();
    const outcome = await createOutcomeOrderExecutor({
      repo,
      readAuthority: vi.fn(),
      market,
      isOnline: () => false,
    }).execute(sellLimit);

    expect(outcome).toMatchObject(receipt("notSent", "offline"));
    expect(repo.submitOrder).not.toHaveBeenCalled();
  });

  it.each([
    [
      "preDispatch → notSent 带原因",
      new L1ActionError("preDispatch", "bad tick"),
      receipt("notSent", "notSent", { error: "bad tick" }),
    ],
    ["传输态不明 → unknown", new Error("Failed to fetch"), UNKNOWN],
  ] as const)("写口抛错 %s：内核 catch，不向壳抛", async (_label, error, expected) => {
    const repo = fakeRepo();
    repo.submitOrder.mockRejectedValue(error);

    await expect(executeWith(repo, sellLimit, vi.fn())).resolves.toMatchObject(expected);
  });

  it("本次签名 agent 被判失效 → agentInvalid + invalidateAgent（签名者由写口报出）", async () => {
    const repo = fakeRepo({
      cloid,
      status: "error",
      error: `User or API Wallet ${AGENT} does not exist.`,
    });

    await expect(executeWith(repo, sellLimit, vi.fn())).resolves.toMatchObject({
      status: "rejected",
      code: "agentInvalid",
      effect: { kind: "invalidateAgent", agentAddress: AGENT },
    });
  });
});

describe("createOutcomeOrderExecutor · execute — 传输态不明按 cloid 查权威态（SIGLA-1517）", () => {
  const limitVars = {
    kind: "limit",
    market,
    side: "buy",
    outcomeSide: "yes",
    size: "30",
    price: "0.5",
    tif: "Gtc",
  } as const;
  const unknownRepo = () => fakeRepo({ cloid, status: "unknown" });

  it.each([
    [
      "挂着 → resting",
      { status: "existing", orderStatus: "open", oid: 91 },
      receipt("accepted", "resting", { side: "buy", outcomeSide: "yes" }),
    ],
    [
      "已成交 → filled",
      { status: "existing", orderStatus: "filled", oid: 92 },
      receipt("accepted", "filled", { side: "buy", outcomeSide: "yes" }),
    ],
    [
      "HL 拒单 → error 带原因",
      { status: "rejected", reason: "tickRejected" },
      receipt("rejected", "error", { error: "tickRejected" }),
    ],
    ["unknownOid → 仍 unknown", { status: "unknown" }, UNKNOWN],
  ] as const)("%s", async (_label, authority, expected) => {
    const read = vi.fn().mockResolvedValue(authority);

    await expect(executeWith(unknownRepo(), limitVars, read)).resolves.toMatchObject(expected);
    expect(read).toHaveBeenCalledWith(cloid, expect.any(AbortSignal));
  });

  it("首次缺失后仍按原 cloid 回读，延迟出现的订单恢复，绝不重发", async () => {
    const repo = unknownRepo();
    const read = vi
      .fn()
      .mockResolvedValueOnce({ status: "unknown" })
      .mockResolvedValue({ status: "existing", orderStatus: "open", oid: 93 });
    await expect(executeWith(repo, limitVars, read)).resolves.toMatchObject(
      receipt("accepted", "resting", { side: "buy", outcomeSide: "yes" }),
    );
    expect(repo.submitOrder).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("权威查询也失败 → 保留 unknown，不把缺证据当拒单", async () => {
    const read = vi.fn().mockRejectedValue(new Error("Failed to fetch"));

    await expect(executeWith(unknownRepo(), limitVars, read)).resolves.toMatchObject(UNKNOWN);
  });

  it("持续缺失只查询三次且不重发", async () => {
    const repo = unknownRepo();
    const read = vi.fn().mockResolvedValue({ status: "unknown" });
    await expect(executeWith(repo, limitVars, read)).resolves.toMatchObject(UNKNOWN);
    expect(read).toHaveBeenCalledTimes(3);
    expect(repo.submitOrder).toHaveBeenCalledOnce();
  });

  it("权威接口挂起也在六秒内返回 unknown，取消查询且不重发", async () => {
    vi.useFakeTimers();
    try {
      const repo = unknownRepo();
      const signals: AbortSignal[] = [];
      const pending = executeWith(repo, limitVars, (_cloid, signal) => {
        signals.push(signal);
        return new Promise(() => undefined);
      });
      await vi.advanceTimersByTimeAsync(6000);
      await expect(pending).resolves.toMatchObject(UNKNOWN);
      expect(signals).toHaveLength(3);
      expect(signals.every((signal) => signal.aborted)).toBe(true);
      expect(repo.submitOrder).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("回读已取消的订单只恢复受理事实，不冒充当前挂单或成交", async () => {
    await expect(
      executeWith(
        unknownRepo(),
        limitVars,
        vi.fn().mockResolvedValue({ status: "existing", orderStatus: "canceled", oid: 94 }),
      ),
    ).resolves.toMatchObject(receipt("accepted", "accepted"));
  });

  it("交易所直接拒单 → rejected 带原文，不查权威态", async () => {
    const read = vi.fn();
    const rejected = { cloid, status: "error", error: "Order has invalid size." } as const;

    await expect(executeWith(fakeRepo(rejected), limitVars, read)).resolves.toMatchObject(
      receipt("rejected", "error", { error: "Order has invalid size." }),
    );
    expect(read).not.toHaveBeenCalled();
  });

  it("回执明确时不查权威态", async () => {
    const repo = fakeRepo({ cloid, status: "resting", oid: 1 });
    const read = vi.fn();

    await executeWith(repo, limitVars, read);

    expect(read).not.toHaveBeenCalled();
  });
});

/** account `UnresolvedWriteAttempts` 的最小同构桩：按写目标登记 / 解除。 */
function ledgerStub() {
  const ledger = new UnresolvedWriteAttempts(undefined);
  vi.spyOn(ledger, "register");
  return ledger;
}

describe("createOutcomeOrderExecutor · 未决写尝试（ADR-0204）", () => {
  const buyYes = {
    kind: "limit",
    market,
    side: "buy",
    outcomeSide: "yes",
    size: "30",
    price: "0.5",
    tif: "Gtc",
  } as const;
  const stillUnknown = () => vi.fn().mockResolvedValue({ status: "unknown" });

  function executorWith(
    repo: ReturnType<typeof fakeRepo> | undefined,
    readAuthority: OutcomeOrderAuthorityReader | undefined,
    unresolved = ledgerStub(),
  ) {
    return {
      unresolved,
      executor: createOutcomeOrderExecutor({
        repo,
        readAuthority,
        market,
        isOnline: online,
        unresolved,
      }),
    };
  }

  it("回执 unknown ⇒ 登记票据（结果 × Yes/No × 买卖）：同目标锁，异目标不锁", async () => {
    const { executor, unresolved } = executorWith(
      fakeRepo({ cloid, status: "unknown" }),
      stillUnknown(),
    );

    await expect(executor.execute(buyYes)).resolves.toMatchObject(UNKNOWN);

    expect(unresolved.register).toHaveBeenCalledWith(
      outcomeTicketWriteTarget(market, "yes", "buy"),
      { cloids: [cloid] },
    );
    expect(executor.isUnresolved("buy", "yes")).toBe(true);
    expect(executor.isUnresolved("sell", "yes")).toBe(false);
    expect(executor.isUnresolved("buy", "no")).toBe(false);
  });

  it("异目标不锁：同一 token 反方向照常发出（不被 buy 侧的未决单挡下）", async () => {
    const repo = fakeRepo({ cloid, status: "unknown" });
    const { executor } = executorWith(repo, stillUnknown());
    await executor.execute(buyYes);

    repo.submitOrder.mockResolvedValue({ cloid, status: "resting", oid: 2 });
    await expect(executor.execute({ ...buyYes, side: "sell" })).resolves.toMatchObject(
      receipt("accepted", "resting", { side: "sell", outcomeSide: "yes" }),
    );
    expect(repo.submitOrder).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["受理", { cloid, status: "resting", oid: 1 }],
    ["拒单", { cloid, status: "error", error: "Order has invalid size." }],
  ] as const)("回执明确（%s）⇒ 不登记", async (_label, submitted) => {
    const { executor, unresolved } = executorWith(fakeRepo(submitted), vi.fn());

    await executor.execute(buyYes);

    expect(unresolved.register).not.toHaveBeenCalled();
  });

  it("抛错 ambiguous（无 cloid）⇒ 登记；重查无可查询身份 ⇒ withheld，锁保留", async () => {
    const repo = fakeRepo();
    repo.submitOrder.mockRejectedValue(new Error("Failed to fetch"));
    const read = vi.fn();
    const { executor } = executorWith(repo, read);

    await executor.execute(buyYes);

    expect(executor.isUnresolved("buy", "yes")).toBe(true);
    await expect(executor.recheck("buy", "yes")).resolves.toEqual({ status: "withheld" });
    expect(read).not.toHaveBeenCalled();
    expect(executor.isUnresolved("buy", "yes")).toBe(true);
  });

  it.each([
    [
      "受理 → resting（保留下单主语），权威态回灌 repo session",
      { status: "existing", orderStatus: "open", oid: 91 },
      receipt("accepted", "resting", { side: "buy", outcomeSide: "yes" }),
    ],
    [
      "拒单 → error 带原因（拒单也是结论）",
      { status: "rejected", reason: "tickRejected" },
      receipt("rejected", "error", { error: "tickRejected" }),
    ],
  ] as const)("recheck 得出结论即解锁：%s", async (_label, authority, expected) => {
    const repo = fakeRepo({ cloid, status: "unknown" });
    const read = stillUnknown();
    const { executor } = executorWith(repo, read);
    await executor.execute(buyYes);
    read.mockResolvedValue(authority);

    await expect(executor.recheck("buy", "yes")).resolves.toMatchObject(expected);

    expect(read).toHaveBeenLastCalledWith(cloid, expect.any(AbortSignal));
    expect(repo.resolveOrderAuthority).toHaveBeenLastCalledWith(cloid, authority);
    expect(executor.isUnresolved("buy", "yes")).toBe(false);
    expect(repo.submitOrder).toHaveBeenCalledOnce();
  });

  it("recheck 仍 unknown ⇒ 锁保留，不重发", async () => {
    const repo = fakeRepo({ cloid, status: "unknown" });
    const { executor } = executorWith(repo, stillUnknown());
    await executor.execute(buyYes);

    await expect(executor.recheck("buy", "yes")).resolves.toMatchObject(UNKNOWN);

    expect(executor.isUnresolved("buy", "yes")).toBe(true);
    expect(repo.submitOrder).toHaveBeenCalledOnce();
  });

  it("未决单的 cloid 随会话账本走：换一个执行器（重挂载）仍能重查并解锁", async () => {
    const unresolved = ledgerStub();
    const first = executorWith(fakeRepo({ cloid, status: "unknown" }), stillUnknown(), unresolved);
    await first.executor.execute(buyYes);

    const read = vi.fn().mockResolvedValue({ status: "existing", orderStatus: "filled", oid: 9 });
    const remounted = executorWith(fakeRepo(), read, unresolved);

    await expect(remounted.executor.recheck("buy", "yes")).resolves.toMatchObject(
      receipt("accepted", "filled", { side: "buy", outcomeSide: "yes" }),
    );
    expect(read).toHaveBeenCalledWith(cloid, expect.any(AbortSignal));
    expect(remounted.executor.isUnresolved("buy", "yes")).toBe(false);
  });

  it("该侧无未决 / 无权威读口 / 无写口 → withheld，不回读", async () => {
    const read = vi.fn();
    const withheld = { status: "withheld" };
    await expect(executorWith(fakeRepo(), read).executor.recheck("buy", "yes")).resolves.toEqual(
      withheld,
    );

    const locked = ledgerStub();
    const repo = fakeRepo({ cloid, status: "unknown" });
    await executorWith(repo, stillUnknown(), locked).executor.execute(buyYes);
    await expect(
      executorWith(repo, undefined, locked).executor.recheck("buy", "yes"),
    ).resolves.toEqual(withheld);
    await expect(
      executorWith(undefined, read, locked).executor.recheck("buy", "yes"),
    ).resolves.toEqual(withheld);
    expect(read).not.toHaveBeenCalled();
  });

  it("无账本（未接会话）⇒ 恒不锁、重查 withheld", async () => {
    const executor = createOutcomeOrderExecutor({
      repo: fakeRepo({ cloid, status: "unknown" }),
      readAuthority: stillUnknown(),
      market,
      isOnline: online,
    });
    await executor.execute(buyYes);

    expect(executor.isUnresolved("buy", "yes")).toBe(false);
    await expect(executor.recheck("buy", "yes")).resolves.toEqual({ status: "withheld" });
  });

  it("无权威读口时提交仍发出：回执不明只保留 unknown", async () => {
    const repo = fakeRepo({ cloid, status: "unknown" });

    await expect(executeWith(repo, buyYes, undefined)).resolves.toMatchObject(UNKNOWN);
    expect(repo.submitOrder).toHaveBeenCalledOnce();
  });
});
