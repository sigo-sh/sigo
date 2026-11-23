/**
 * perps 未决写尝试（ADR-0204 决策 3 及其修订）：回执 `unknown` 登记、同目标裁决锁住而异目标不锁；
 * 持仓写目标由后台补查 / Chase 孤儿腿看守得出结论后解锁，票据写目标只经显式重查
 * （`recheckOrderForReceipt`，按原 cloid 回读）或「我已核实」解锁。
 *
 * 测试面 = 提交编排 `submitOrderForReceipt` / `startChaseForReceipt` + 票据 runtime 发布的裁决与
 * 成品写动作；账本用 account 的真实现（其身份语义与编排另有自测，见 ADR-0215）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { UnresolvedAttemptLedger } from "@sigla/account";
import { lockUnresolvedVerdict } from "@sigla/account/server";
import { UnresolvedWriteAttempts } from "@sigla/account/testing";
import { asAddress, L1ActionError, type Cloid } from "@sigla/shared-kernel";
import { ChaseStartupUnconfirmedError, DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { OrderSide } from "../../../domain/value-objects/orderDraftTypes";
import type { ChaseOrderVars, PlaceOrderVars } from "../../../domain/value-objects/orderIntent";
import { readOrderTicketDraft, seedOrderTicketDraft } from "../ticket/orderTicketState";
import { PerpsOrderTicketRuntime } from "../ticket/PerpsOrderTicketRuntime";
import type { ResolvePerpsOrderTicketInput } from "../ticket/resolveOrderTicket";
import {
  recheckOrderForReceipt,
  startChaseForReceipt,
  submitOrderForReceipt,
} from "./orderReceipt";
import type { OrderSubmissionOutcome } from "./OrderSubmitter";
import { positionWriteTarget, ticketWriteTarget, unresolvedControlOf } from "./unresolvedAttempt";

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const signedBy = asAddress("0x2222222222222222222222222222222222222222");
const cloid = "0x00000000000000000000000000000001" as Cloid;
const marketBuy: PlaceOrderVars = {
  kind: "market",
  market,
  side: "buy",
  size: "0.01",
  slippageBps: 800,
  mid: "50000",
};
const chaseBuy: ChaseOrderVars = {
  kind: "chase",
  market,
  side: "buy",
  size: "0.01",
  boundaryPrice: null,
};
const UNKNOWN: Extract<OrderSubmissionOutcome, { status: "unknown" }> = {
  status: "unknown",
  attempts: [{ cloid, role: "single", index: 0, status: "unknown" }],
};
const ACCEPTED: OrderSubmissionOutcome = {
  status: "accepted",
  acceptance: "all",
  attempts: [{ cloid, role: "single", index: 0, status: "accepted", orderStatus: "open", oid: 7 }],
};

function memoryLedger(): UnresolvedWriteAttempts {
  return new UnresolvedWriteAttempts(undefined);
}

/** 手动放行的补查：测试决定它何时、以什么结论返回。 */
function deferredReconcile() {
  let settle: (outcome: OrderSubmissionOutcome) => void = () => undefined;
  const reconcile = vi.fn(
    () =>
      new Promise<OrderSubmissionOutcome>((resolve) => {
        settle = resolve;
      }),
  );
  return {
    reconcile,
    conclude: async (outcome: OrderSubmissionOutcome) => {
      settle(outcome);
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

describe("submitOrderForReceipt — 未决写尝试登记与补查解除", () => {
  it("持仓写目标：回执 unknown ⇒ 登记（带原 cloid）；后台补查得出结论 ⇒ 解除", async () => {
    const ledger = memoryLedger();
    const target = positionWriteTarget("BTC");
    const followUp = deferredReconcile();
    const receipt = await submitOrderForReceipt({
      vars: marketBuy,
      isOnline: () => true,
      submission: {
        submit: async () => UNKNOWN,
        signerAddress: async () => signedBy,
        reconcile: followUp.reconcile,
      },
      unresolved: { ledger, target },
    });

    expect(receipt.status).toBe("unknown");
    expect(ledger.isUnresolved(target)).toBe(true);
    expect(ledger.latestCloid(target)).toBe(cloid);
    expect(followUp.reconcile).toHaveBeenCalledWith(UNKNOWN);

    await followUp.conclude(ACCEPTED);
    expect(ledger.isUnresolved(target)).toBe(false);
  });

  it("持仓写目标：补查仍查不到 ⇒ 留锁（只能等用户确认已核实）", async () => {
    const ledger = memoryLedger();
    const target = positionWriteTarget("BTC");
    const followUp = deferredReconcile();
    await submitOrderForReceipt({
      vars: marketBuy,
      isOnline: () => true,
      submission: {
        submit: async () => UNKNOWN,
        signerAddress: async () => signedBy,
        reconcile: followUp.reconcile,
      },
      unresolved: { ledger, target },
    });

    await followUp.conclude(UNKNOWN);
    expect(ledger.isUnresolved(target)).toBe(true);
  });

  it("票据写目标：回执 unknown ⇒ 登记，不后台补查（草稿还在，后台解锁 = 重复下单窗口）", async () => {
    const ledger = memoryLedger();
    const target = ticketWriteTarget("BTC", "buy");
    const reconcile = vi.fn(async () => ACCEPTED);
    await submitOrderForReceipt({
      vars: marketBuy,
      isOnline: () => true,
      submission: { submit: async () => UNKNOWN, signerAddress: async () => signedBy, reconcile },
      unresolved: { ledger, target },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(reconcile).not.toHaveBeenCalled();
    expect(ledger.isUnresolved(target)).toBe(true);
    expect(ledger.latestCloid(target)).toBe(cloid);
  });

  it("抛错的结果不明（无订单身份）⇒ 登记，不补查", async () => {
    const ledger = memoryLedger();
    const target = positionWriteTarget("BTC");
    const reconcile = vi.fn();
    const receipt = await submitOrderForReceipt({
      vars: marketBuy,
      isOnline: () => true,
      submission: {
        submit: async () => {
          throw new L1ActionError("ambiguous", "Failed to fetch");
        },
        signerAddress: async () => signedBy,
        reconcile,
      },
      unresolved: { ledger, target },
    });

    expect(receipt.status).toBe("unknown");
    expect(ledger.isUnresolved(target)).toBe(true);
    expect(reconcile).not.toHaveBeenCalled();
  });

  it.each([
    ["accepted", async (): Promise<OrderSubmissionOutcome> => ACCEPTED],
    [
      "rejected",
      async (): Promise<OrderSubmissionOutcome> => ({
        status: "rejected",
        attempts: [],
        reason: "Insufficient margin to place order.",
      }),
    ],
  ])("回执 %s ⇒ 不登记", async (_status, submit) => {
    const ledger = memoryLedger();
    await submitOrderForReceipt({
      vars: marketBuy,
      isOnline: () => true,
      submission: { submit, signerAddress: async () => signedBy },
      unresolved: { ledger, target: ticketWriteTarget("BTC", "buy") },
    });
    expect(ledger.getSnapshot().size).toBe(0);
  });
});

describe("recheckOrderForReceipt — 票据写目标的显式重查", () => {
  const target = ticketWriteTarget("BTC", "buy");

  async function lockedTicket(
    ledger: UnresolvedAttemptLedger,
    outcome: Extract<OrderSubmissionOutcome, { status: "unknown" }> = UNKNOWN,
  ) {
    await submitOrderForReceipt({
      vars: marketBuy,
      isOnline: () => true,
      submission: { submit: async () => outcome, signerAddress: async () => signedBy },
      unresolved: { ledger, target },
    });
  }

  it("按原 cloid 回读（不重发），得出结论 ⇒ 回执 + 解除", async () => {
    const ledger = memoryLedger();
    await lockedTicket(ledger);
    const submit = vi.fn();
    const reconcile = vi.fn(async () => ACCEPTED);

    const receipt = await recheckOrderForReceipt({
      submission: { submit, signerAddress: async () => signedBy, reconcile },
      coin: "BTC",
      unresolved: { ledger, target },
    });

    expect(receipt).toMatchObject({ status: "accepted", code: "open.accepted" });
    expect(reconcile).toHaveBeenCalledWith(UNKNOWN);
    expect(submit).not.toHaveBeenCalled();
    expect(ledger.isUnresolved(target)).toBe(false);
  });

  it("仍不明 / 回读抛错 ⇒ unknown 回执，留锁", async () => {
    const ledger = memoryLedger();
    await lockedTicket(ledger);
    for (const reconcile of [
      vi.fn(async () => UNKNOWN),
      vi.fn(async (): Promise<OrderSubmissionOutcome> => {
        throw new Error("network down");
      }),
    ]) {
      const receipt = await recheckOrderForReceipt({
        submission: { submit: vi.fn(), signerAddress: async () => signedBy, reconcile },
        coin: "BTC",
        unresolved: { ledger, target },
      });
      expect(receipt.status).toBe("unknown");
      expect(ledger.isUnresolved(target)).toBe(true);
    }
  });

  it("无可重查（写口缺席 / 无未决 / 抛错路径无 cloid）⇒ withheld", async () => {
    const reconcile = vi.fn(async () => ACCEPTED);
    const writer = { submit: vi.fn(), signerAddress: async () => signedBy, reconcile };
    const ledger = memoryLedger();
    await lockedTicket(ledger);
    await expect(
      recheckOrderForReceipt({
        submission: undefined,
        coin: "BTC",
        unresolved: { ledger, target },
      }),
    ).resolves.toEqual({ status: "withheld" });

    const idle = memoryLedger();
    await expect(
      recheckOrderForReceipt({
        submission: writer,
        coin: "BTC",
        unresolved: { ledger: idle, target },
      }),
    ).resolves.toEqual({ status: "withheld" });

    const thrown = memoryLedger();
    await submitOrderForReceipt({
      vars: marketBuy,
      isOnline: () => true,
      submission: {
        submit: async () => {
          throw new L1ActionError("ambiguous", "Failed to fetch");
        },
        signerAddress: async () => signedBy,
      },
      unresolved: { ledger: thrown, target },
    });
    await expect(
      recheckOrderForReceipt({
        submission: writer,
        coin: "BTC",
        unresolved: { ledger: thrown, target },
      }),
    ).resolves.toEqual({ status: "withheld" });
    expect(reconcile).not.toHaveBeenCalled();
    expect(thrown.isUnresolved(target)).toBe(true);
  });

  it("迟到的旧重查不解除同一目标上后来又登记的另一次未决", async () => {
    const ledger = memoryLedger();
    await lockedTicket(ledger);
    const followUp = deferredReconcile();
    const stale = recheckOrderForReceipt({
      submission: {
        submit: vi.fn(),
        signerAddress: async () => signedBy,
        reconcile: followUp.reconcile,
      },
      coin: "BTC",
      unresolved: { ledger, target },
    });
    await vi.waitFor(() => expect(followUp.reconcile).toHaveBeenCalledOnce());

    // 重查在途时同一目标又登记一次未决（另一条 cloid，如快捷单同目标再交一笔）。
    const second = "0x00000000000000000000000000000002" as Cloid;
    await lockedTicket(ledger, {
      status: "unknown",
      attempts: [{ cloid: second, role: "single", index: 0, status: "unknown" }],
    });

    await followUp.conclude(ACCEPTED);
    await expect(stale).resolves.toMatchObject({ status: "accepted" });
    expect(ledger.isUnresolved(target)).toBe(true);
    expect(ledger.latestCloid(target)).toBe(second);
  });
});

describe("startChaseForReceipt — 孤儿腿看守得出结论后解除", () => {
  it("启动未确认（孤儿腿）⇒ 登记；看守读到该腿结论 ⇒ 解除，别的腿结论不解除", async () => {
    const ledger = memoryLedger();
    const target = ticketWriteTarget("BTC", "buy");
    const receipt = await startChaseForReceipt({
      vars: chaseBuy,
      isOnline: () => true,
      runner: {
        start: async () => {
          throw new ChaseStartupUnconfirmedError("Chase order could not be confirmed.", cloid);
        },
      },
      unresolved: { ledger, target },
    });

    expect(receipt.status).toBe("unknown");
    expect(ledger.isUnresolved(target)).toBe(true);

    ledger.concludeCloid("0x00000000000000000000000000000009" as Cloid);
    expect(ledger.isUnresolved(target)).toBe(true);

    ledger.concludeCloid(cloid);
    expect(ledger.isUnresolved(target)).toBe(false);
  });

  it("看守在回执返回前就读到结论 ⇒ 不被回执收尾再锁上", async () => {
    const ledger = memoryLedger();
    const target = ticketWriteTarget("BTC", "buy");
    const receipt = await startChaseForReceipt({
      vars: chaseBuy,
      isOnline: () => true,
      runner: {
        start: async () => {
          throw new ChaseStartupUnconfirmedError("Chase order could not be confirmed.", cloid);
        },
      },
      // 读签名者的 await 期间看守先得出结论。
      signerAddress: async () => {
        ledger.concludeCloid(cloid);
        return signedBy;
      },
      unresolved: { ledger, target },
    });

    expect(receipt.status).toBe("unknown");
    expect(ledger.isUnresolved(target)).toBe(false);
  });

  it("没有孤儿腿的结果不明（被中断）⇒ 登记，无看守可解除", async () => {
    const ledger = memoryLedger();
    const target = positionWriteTarget("BTC");
    await startChaseForReceipt({
      vars: chaseBuy,
      isOnline: () => true,
      runner: {
        start: async () => {
          throw new L1ActionError("ambiguous", "Chase startup was interrupted");
        },
      },
      unresolved: { ledger, target },
    });

    ledger.concludeCloid(cloid);
    expect(ledger.isUnresolved(target)).toBe(true);
  });
});

describe("lockUnresolvedVerdict — 裁决层读锁", () => {
  const runnable = { canRun: true as const, run: async () => "ok" };

  it("目标未决 ⇒ canRun:false / unresolvedAttempt / attemptable，压过原裁决", () => {
    const ledger = memoryLedger();
    const target = positionWriteTarget("BTC");
    ledger.register(target);

    expect(
      lockUnresolvedVerdict(runnable, unresolvedControlOf({ ledger, target }), "unresolvedAttempt"),
    ).toEqual({
      canRun: false,
      reason: "unresolvedAttempt",
      attemptable: true,
    });
  });

  it("异目标或无目标 ⇒ 原样返回", () => {
    const ledger = memoryLedger();
    ledger.register(positionWriteTarget("ETH"));

    expect(
      lockUnresolvedVerdict(
        runnable,
        unresolvedControlOf({ ledger, target: positionWriteTarget("BTC") }),
        "unresolvedAttempt",
      ),
    ).toBe(runnable);
    expect(
      lockUnresolvedVerdict(runnable, unresolvedControlOf(undefined), "unresolvedAttempt"),
    ).toBe(runnable);
  });
});

describe("票据 runtime — unknown 后同目标锁住、异目标不锁、只经显式重查解锁", () => {
  let stop: (() => void) | undefined;
  afterEach(() => {
    stop?.();
    stop = undefined;
  });

  function ticketWith(
    ledger: UnresolvedAttemptLedger,
    followUp: ReturnType<typeof deferredReconcile>,
  ) {
    const read = (): Omit<ResolvePerpsOrderTicketInput, "draft" | "attempted"> => ({
      market,
      leverage: 10,
      marginMode: "cross",
      isTradingModeAuthoritative: true,
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status: "unavailable" },
      mid: "50000",
      mark: "50000",
      unresolved: {
        buy: ledger.isUnresolved(ticketWriteTarget(market.coin, "buy")),
        sell: ledger.isUnresolved(ticketWriteTarget(market.coin, "sell")),
      },
    });
    const runtime = new PerpsOrderTicketRuntime({
      identity: "unresolved-attempt:BTC",
      unresolved: ledger,
      read,
      execute: (vars) =>
        vars.kind === "chase"
          ? Promise.reject(new Error("not under test"))
          : submitOrderForReceipt({
              vars,
              isOnline: () => true,
              submission: {
                submit: async () => UNKNOWN,
                signerAddress: async () => signedBy,
                reconcile: followUp.reconcile,
              },
              unresolved: { ledger, target: ticketWriteTarget(vars.market.coin, vars.side) },
            }),
      recheck: (side) =>
        recheckOrderForReceipt({
          submission: {
            submit: async () => UNKNOWN,
            signerAddress: async () => signedBy,
            reconcile: followUp.reconcile,
          },
          coin: market.coin,
          unresolved: { ledger, target: ticketWriteTarget(market.coin, side) },
        }),
    });
    stop = runtime.activate();
    seedOrderTicketDraft({ tab: "market", sizeInput: "0.01" }, market.coin);
    const action = (side: OrderSide) =>
      runtime.createAction(
        { side, confirmBeforeOrder: false, requestConfirmation: async () => true },
        { gateKind: "Ready", guard: () => true, requestEnableTrading: vi.fn(), connect: vi.fn() },
      );
    return { runtime, action, verdict: (side: OrderSide) => runtime.read()[side] };
  }

  it("买侧 unknown ⇒ 买侧锁成 unresolvedAttempt（可点、点了带原因），卖侧照常；显式重查出结论后解锁", async () => {
    const ledger = memoryLedger();
    const followUp = deferredReconcile();
    const ticket = ticketWith(ledger, followUp);
    expect(ticket.verdict("buy").canSubmit).toBe(true);

    const first = await ticket.action("buy").run();
    expect(first.ran && first.result.status).toBe("unknown");

    const locked = ticket.verdict("buy");
    expect(locked).toMatchObject({
      canSubmit: false,
      button: "attemptable",
      reason: { code: "unresolvedAttempt", field: "form" },
    });
    const buyAction = ticket.action("buy");
    expect(buyAction.disabled).toBe(false);
    const retry = await buyAction.run();
    expect(retry).toMatchObject({
      ran: false,
      reason: { kind: "action", reason: { issue: { code: "unresolvedAttempt" } } },
    });
    expect(ticket.verdict("sell").canSubmit).toBe(true);
    // 不后台补查：草稿还在，后台静默解锁再点一次就是重复下单（ADR-0204 修订）。
    expect(followUp.reconcile).not.toHaveBeenCalled();

    const recheck = ticket.runtime.controller.runtime.recoverUnknownOrder();
    expect(ticket.runtime.recoveryStatus.getState().isPending).toBe(true);
    await followUp.conclude(ACCEPTED);
    await expect(recheck).resolves.toMatchObject({ status: "accepted" });

    expect(ticket.runtime.recoveryStatus.getState().isPending).toBe(false);
    expect(ticket.verdict("buy").canSubmit).toBe(true);
    // 永续受理收尾按 `clearDraftOnAccept: false` 保留草稿（与直接受理同口径），只清尝试位。
    expect(readOrderTicketDraft()).toMatchObject({ sizeInput: "0.01" });
  });

  it("显式重查仍不明 ⇒ 留锁；重查不再发出提交", async () => {
    const ledger = memoryLedger();
    const followUp = deferredReconcile();
    const ticket = ticketWith(ledger, followUp);
    await ticket.action("buy").run();

    const recheck = ticket.runtime.controller.runtime.recoverUnknownOrder("buy");
    await followUp.conclude(UNKNOWN);
    await expect(recheck).resolves.toMatchObject({ status: "unknown" });
    expect(ticket.verdict("buy")).toMatchObject({ reason: { code: "unresolvedAttempt" } });
  });

  it("成品写动作附该侧的解除控制：「我已核实」resolve 后同侧解锁、另一侧不受影响", async () => {
    const ledger = memoryLedger();
    const followUp = deferredReconcile();
    const ticket = ticketWith(ledger, followUp);
    expect(ticket.action("buy").unresolved.isUnresolved).toBe(false);

    await ticket.action("buy").run();
    expect(ticket.action("buy").unresolved.isUnresolved).toBe(true);
    expect(ticket.action("sell").unresolved.isUnresolved).toBe(false);
    expect(ticket.verdict("buy").canSubmit).toBe(false);

    ticket.action("sell").unresolved.resolve();
    expect(ticket.verdict("buy").canSubmit).toBe(false);

    ticket.action("buy").unresolved.resolve();
    expect(ticket.action("buy").unresolved.isUnresolved).toBe(false);
    expect(ticket.verdict("buy").canSubmit).toBe(true);
  });
});
