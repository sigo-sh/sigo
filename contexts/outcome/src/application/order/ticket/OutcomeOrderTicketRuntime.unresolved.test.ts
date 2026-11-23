/**
 * outcome 下单票接入未决写尝试（ADR-0204 决策 3）：runtime × 真执行器 × 会话账本桩，
 * 从「提交回执 unknown」到「裁决锁 / 重查解锁」走完整链路。
 */
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UnresolvedWriteAttempts } from "@sigla/account/testing";
import type { Cloid } from "@sigla/shared-kernel";

import { OutcomeMarket } from "../../../domain/entities/OutcomeMarket";
import { outcomeOrderDraftTestDriver, seedOutcomeOrderDraft } from "../../../testing";
import { createOutcomeOrderExecutor } from "../executeOutcomeOrderTicket";
import { outcomeTicketWriteTarget } from "../outcomeUnresolvedAttempt";
import {
  OutcomeOrderTicketRuntime,
  type OutcomeOrderTicketReceived,
} from "./OutcomeOrderTicketRuntime";

const market = new OutcomeMarket({
  outcomeId: 7003,
  name: "Akami",
  questionName: "Q",
  quoteToken: "USDH",
  szDecimals: 0,
  minNotional: 10,
});

const received: OutcomeOrderTicketReceived = {
  market,
  availableQuote: new BigNumber(1000),
  availableShares: { yes: new BigNumber(100), no: new BigNumber(100) },
  mids: { yes: "0.6", no: "0.4" },
};

const cloid = "0x00000000000000000000000000000001" as Cloid;
const gate = { gateKind: "Ready" as const, guard: () => true };

/** account 的真账本（身份语义另有自测，ADR-0215）。 */
function ledgerStub() {
  return new UnresolvedWriteAttempts(undefined);
}

let release: () => void = () => undefined;

function harness() {
  const ledger = ledgerStub();
  const repo = {
    submitOrder: vi.fn().mockResolvedValue({ cloid, status: "unknown" }),
    resolveOrderAuthority: vi.fn(),
    signerAddress: vi.fn().mockResolvedValue("0x1111111111111111111111111111111111111111"),
  };
  const read = vi.fn().mockResolvedValue({ status: "unknown" });
  const runtime = new OutcomeOrderTicketRuntime({
    identity: "account:7003",
    writerReady: true,
    read: () => received,
    subscribeInputs: (listener) => ledger.subscribe(listener),
    executor: createOutcomeOrderExecutor({
      repo,
      readAuthority: read,
      market,
      isOnline: () => true,
      unresolved: ledger,
    }),
  });
  release = runtime.activate();
  return { runtime, ledger, repo, read };
}

function fillLimit(runtime: OutcomeOrderTicketRuntime) {
  runtime.controller.dispatch({ type: "enterPrice", value: "0.5" });
  runtime.controller.dispatch({ type: "enterSize", value: "40" });
}

beforeEach(() => {
  vi.useFakeTimers();
  seedOutcomeOrderDraft({ orderType: "limit", outcomeSide: "yes" });
});

afterEach(() => {
  release();
  vi.useRealTimers();
});

/** 提交回读三次各两秒：推进假时钟跑完。 */
async function settled<T>(pending: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(6000);
  return pending;
}

describe("outcome 下单票 × 未决写尝试", () => {
  it("unknown 后同目标锁（可点、不再发出），异目标（反方向 / 另一侧 token）不锁", async () => {
    const { runtime, repo } = harness();
    fillLimit(runtime);

    await expect(settled(runtime.createAction({ side: "buy" }, gate).run())).resolves.toMatchObject(
      { ran: true, result: { status: "unknown" } },
    );

    fillLimit(runtime);
    const snapshot = runtime.controller.display.getSnapshot();
    expect(snapshot.buy).toMatchObject({
      canSubmit: false,
      button: "attemptable",
      reason: { code: "unresolvedAttempt" },
    });
    expect(snapshot.sell.reason?.code).not.toBe("unresolvedAttempt");
    await expect(runtime.createAction({ side: "buy" }, gate).run()).resolves.toMatchObject({
      ran: false,
    });
    expect(repo.submitOrder).toHaveBeenCalledOnce();

    runtime.controller.dispatch({ type: "chooseOutcomeSide", outcomeSide: "no" });
    expect(runtime.controller.display.getSnapshot().buy.reason?.code).not.toBe("unresolvedAttempt");
  });

  it("重查出结论后解锁，且与直接受理同一条收尾（清草稿）", async () => {
    const { runtime, read, repo } = harness();
    fillLimit(runtime);
    await settled(runtime.createAction({ side: "buy" }, gate).run());
    fillLimit(runtime);
    read.mockResolvedValue({ status: "existing", orderStatus: "filled", oid: 9 });

    await expect(runtime.controller.runtime.recoverUnknownOrder()).resolves.toMatchObject({
      status: "accepted",
    });

    expect(read).toHaveBeenLastCalledWith(cloid, expect.any(AbortSignal));
    expect(runtime.controller.display.getSnapshot().buy.reason?.code).not.toBe("unresolvedAttempt");
    expect(outcomeOrderDraftTestDriver.read()).toMatchObject({ price: "", sizeInput: "" });
    expect(repo.submitOrder).toHaveBeenCalledOnce();
  });

  it("重查仍不明 ⇒ 锁保留", async () => {
    const { runtime } = harness();
    fillLimit(runtime);
    await settled(runtime.createAction({ side: "buy" }, gate).run());

    await settled(runtime.controller.runtime.recoverUnknownOrder());

    expect(runtime.controller.display.getSnapshot().buy.reason?.code).toBe("unresolvedAttempt");
  });

  it("账本在 runtime 之外解除（如用户确认已核实）⇒ 订阅通知后裁决即解锁", async () => {
    const { runtime, ledger } = harness();
    fillLimit(runtime);
    await settled(runtime.createAction({ side: "buy" }, gate).run());
    expect(runtime.controller.display.getSnapshot().buy.reason?.code).toBe("unresolvedAttempt");

    ledger.resolve(outcomeTicketWriteTarget(market, "yes", "buy"));
    // 输入变化走展示合帧发布（非编辑即时发布）：推进一帧。
    await vi.advanceTimersByTimeAsync(50);

    expect(runtime.controller.display.getSnapshot().buy.reason?.code).not.toBe("unresolvedAttempt");
  });

  it("成品写动作附解除控制：「我已核实」只解当刻草稿所选 Yes/No 的该侧目标", async () => {
    const { runtime, ledger } = harness();
    const yesBuy = outcomeTicketWriteTarget(market, "yes", "buy");
    const noBuy = outcomeTicketWriteTarget(market, "no", "buy");
    ledger.register(noBuy);
    fillLimit(runtime);
    await settled(runtime.createAction({ side: "buy" }, gate).run());

    const action = runtime.createAction({ side: "buy" }, gate);
    expect(action.unresolved.isUnresolved).toBe(true);
    expect(runtime.createAction({ side: "sell" }, gate).unresolved.isUnresolved).toBe(false);

    // 控制在 Yes 时拿到、切到 No 后才点：解的是点击当刻的目标。
    runtime.controller.dispatch({ type: "chooseOutcomeSide", outcomeSide: "no" });
    action.unresolved.resolve();
    expect(ledger.isUnresolved(noBuy)).toBe(false);
    expect(ledger.isUnresolved(yesBuy)).toBe(true);

    runtime.controller.dispatch({ type: "chooseOutcomeSide", outcomeSide: "yes" });
    runtime.createAction({ side: "buy" }, gate).unresolved.resolve();
    await vi.advanceTimersByTimeAsync(50);
    expect(runtime.createAction({ side: "buy" }, gate).unresolved.isUnresolved).toBe(false);
    expect(runtime.controller.display.getSnapshot().buy.reason?.code).not.toBe("unresolvedAttempt");
  });
});
