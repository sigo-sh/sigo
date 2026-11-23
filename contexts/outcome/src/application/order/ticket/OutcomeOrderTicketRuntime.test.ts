import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OutcomeMarket } from "../../../domain/entities/OutcomeMarket";
import {
  createFakeOutcomeOrderExecutor,
  outcomeOrderDraftTestDriver,
  seedOutcomeOrderDraft,
} from "../../../testing";
import type { OutcomeOrderExecutor } from "../executeOutcomeOrderTicket";
import type {
  OutcomeOrderReceipt,
  OutcomeOrderTicketSubmitOutcome as OutcomeOrderTicketExecution,
} from "../outcomeOrderFeedback";
import {
  OutcomeOrderTicketRuntime,
  type OutcomeOrderTicketReceived,
  type OutcomeOrderTicketRuntimeInput,
} from "./OutcomeOrderTicketRuntime";

const market = new OutcomeMarket({
  outcomeId: 7003,
  name: "Akami",
  questionName: "Q",
  quoteToken: "USDH",
  szDecimals: 0,
  minNotional: 10,
});

const RESTING: OutcomeOrderReceipt = {
  status: "accepted",
  finality: "working",
  tone: "success",
  code: "resting",
  params: { side: "buy", outcomeSide: "yes" },
};
const FILLED: OutcomeOrderReceipt = { ...RESTING, code: "filled" };
const REJECTED: OutcomeOrderReceipt = {
  status: "rejected",
  finality: "failed",
  tone: "error",
  code: "error",
  params: {},
};
const UNKNOWN: OutcomeOrderReceipt = {
  status: "unknown",
  finality: "failed",
  tone: "warning",
  code: "unknown",
  params: {},
};
const WITHHELD = { status: "withheld" };

const received: OutcomeOrderTicketReceived = {
  market,
  availableQuote: new BigNumber(1000),
  availableShares: { yes: new BigNumber(30), no: new BigNumber(7) },
  mids: { yes: "0.6", no: "0.4" },
};

const gate = { gateKind: "Ready" as const, guard: () => true };

let release: () => void = () => undefined;

function mount(
  overrides: Partial<Omit<OutcomeOrderTicketRuntimeInput, "executor">> &
    Partial<OutcomeOrderExecutor> = {},
) {
  const {
    execute = vi.fn(async (): Promise<OutcomeOrderReceipt> => RESTING),
    recheck,
    isUnresolved,
    ...input
  } = overrides;
  const runtime = new OutcomeOrderTicketRuntime({
    identity: "account:7003",
    writerReady: true,
    read: () => received,
    executor: createFakeOutcomeOrderExecutor({
      execute,
      ...(recheck ? { recheck } : {}),
      ...(isUnresolved ? { isUnresolved } : {}),
    }),
    ...input,
  });
  release = runtime.activate();
  return { runtime, execute };
}

beforeEach(() => {
  seedOutcomeOrderDraft();
});

afterEach(() => {
  release();
  vi.clearAllMocks();
});

describe("OutcomeOrderTicketRuntime", () => {
  it("裁决按草稿所选侧取余额与 mid：切到 No 侧即读 No 的持仓与价", () => {
    const { runtime } = mount();
    expect(runtime.controller.display.getSnapshot().fields).toMatchObject({
      outcomeSide: "yes",
      mid: "0.6",
    });
    expect(runtime.controller.display.getSnapshot().fields.availableShares.toFixed()).toBe("30");

    runtime.controller.dispatch({ type: "chooseOutcomeSide", outcomeSide: "no" });

    const { fields } = runtime.controller.display.getSnapshot();
    expect(fields.mid).toBe("0.4");
    expect(fields.availableShares.toFixed()).toBe("7");
  });

  it("不可提交草稿的点击 = 一次提交尝试：置尝试位亮出数量格，不发请求", async () => {
    const { runtime, execute } = mount();
    const action = runtime.createAction({ side: "buy" }, gate);

    expect(runtime.controller.display.getSnapshot().buy.feedback.has("size")).toBe(false);
    const outcome = await action.run();

    expect(outcome).toMatchObject({
      ran: false,
      reason: { kind: "action", reason: { focus: "price" } },
    });
    expect(runtime.controller.display.getSnapshot().buy.feedback.has("size")).toBe(true);
    expect(execute).not.toHaveBeenCalled();
  });

  it("受理（resting）：执行裁决出的 vars、清空价与量、尝试位作废；结果带冻结载荷", async () => {
    const { runtime, execute } = mount();
    runtime.controller.dispatch({ type: "enterPrice", value: "0.5" });
    runtime.controller.dispatch({ type: "enterSize", value: "40" });
    const action = runtime.createAction({ side: "buy" }, gate);

    const outcome = await action.run();

    const vars = {
      kind: "limit",
      market,
      side: "buy",
      outcomeSide: "yes",
      size: "40",
      price: "0.5",
      tif: "Gtc",
    };
    expect(execute).toHaveBeenCalledExactlyOnceWith(vars);
    expect(outcome).toEqual({
      ran: true,
      result: { ...RESTING, attempt: { side: "buy", vars } },
    });
    expect(outcomeOrderDraftTestDriver.read()).toMatchObject({
      side: "buy",
      outcomeSide: "yes",
      orderType: "limit",
      price: "",
      sizeInput: "",
    });
  });

  it("submit(side) 对不可提交草稿 → notSent / blocked 回执，不调写口（ADR-0187）", async () => {
    const { runtime, execute } = mount();

    await expect(runtime.controller.submit("buy")).resolves.toEqual({
      status: "notSent",
      finality: "failed",
      tone: "error",
      code: "blocked",
      params: {},
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it("交易所拒单（error）不清草稿：用户可直接改后重试", async () => {
    const { runtime } = mount({
      execute: vi.fn(async (): Promise<OutcomeOrderReceipt> => REJECTED),
    });
    runtime.controller.dispatch({ type: "enterPrice", value: "0.5" });
    runtime.controller.dispatch({ type: "enterSize", value: "40" });

    await runtime.createAction({ side: "buy" }, gate).run();

    expect(outcomeOrderDraftTestDriver.read()).toMatchObject({ price: "0.5", sizeInput: "40" });
  });

  it("结果未知后未决写尝试锁住同票据：按钮可点（提示去核实），再次触发不执行写口", async () => {
    let unresolved = false;
    const execute = vi.fn(async (): Promise<OutcomeOrderReceipt> => {
      unresolved = true;
      return UNKNOWN;
    });
    const { runtime } = mount({
      execute,
      isUnresolved: (side) => side === "buy" && unresolved,
    });
    runtime.controller.dispatch({ type: "enterPrice", value: "0.5" });
    runtime.controller.dispatch({ type: "enterSize", value: "40" });
    await runtime.createAction({ side: "buy" }, gate).run();
    const action = runtime.createAction({ side: "buy" }, gate);
    expect(action.disabled).toBe(false);
    expect(runtime.controller.display.getSnapshot().buy.reason?.code).toBe("unresolvedAttempt");
    expect(runtime.controller.display.getSnapshot().sell.reason?.code).not.toBe(
      "unresolvedAttempt",
    );
    await expect(action.run()).resolves.toMatchObject({ ran: false });
    expect(execute).toHaveBeenCalledOnce();
    expect(outcomeOrderDraftTestDriver.read().sizeInput).toBe("40");
  });

  it("显式重查恢复原订单、解除未决锁，重复查询共用一次只读动作", async () => {
    let unresolved = true;
    let resolve!: (result: OutcomeOrderTicketExecution) => void;
    const recheck = vi.fn(
      () =>
        new Promise<OutcomeOrderTicketExecution>((done) => {
          resolve = done;
        }),
    );
    const { runtime, execute } = mount({ isUnresolved: () => unresolved, recheck });
    runtime.controller.dispatch({ type: "enterPrice", value: "0.5" });
    runtime.controller.dispatch({ type: "enterSize", value: "40" });
    expect(runtime.controller.display.getSnapshot().buy.reason?.code).toBe("unresolvedAttempt");
    const first = runtime.controller.runtime.recoverUnknownOrder();
    expect(runtime.controller.runtime.recoveryStatus.getState().isPending).toBe(true);
    const second = runtime.controller.runtime.recoverUnknownOrder();
    expect(recheck).toHaveBeenCalledExactlyOnceWith("buy", "yes");
    unresolved = false;
    resolve(RESTING);
    await expect(first).resolves.toEqual(RESTING);
    await expect(second).resolves.toEqual(RESTING);
    expect(runtime.controller.runtime.recoveryStatus.getState().isPending).toBe(false);
    expect(execute).not.toHaveBeenCalled();
    expect(runtime.controller.display.getSnapshot().buy.reason?.code).not.toBe("unresolvedAttempt");
    // 原单已被回读证实受理：输入同直接受理一样清空，免得再点一次重复下单。
    expect(outcomeOrderDraftTestDriver.read()).toMatchObject({ price: "", sizeInput: "" });
  });

  it("重查确认受理清该侧尝试位；重查期间用户改过草稿则保留草稿", async () => {
    let resolve!: (result: OutcomeOrderTicketExecution) => void;
    const { runtime } = mount({
      isUnresolved: () => true,
      recheck: () =>
        new Promise<OutcomeOrderTicketExecution>((done) => {
          resolve = done;
        }),
    });
    await runtime.createAction({ side: "buy" }, gate).run();
    expect(runtime.controller.display.getSnapshot().buy.feedback.has("size")).toBe(true);
    runtime.controller.dispatch({ type: "enterPrice", value: "0.5" });
    runtime.controller.dispatch({ type: "enterSize", value: "40" });

    const recheck = runtime.controller.runtime.recoverUnknownOrder();
    runtime.controller.dispatch({ type: "enterSize", value: "45" });
    resolve(FILLED);
    await recheck;

    expect(outcomeOrderDraftTestDriver.read()).toMatchObject({ price: "0.5", sizeInput: "45" });
    runtime.controller.dispatch({ type: "enterSize", value: "" });
    expect(runtime.controller.display.getSnapshot().buy.feedback.has("size")).toBe(false);
  });

  it.each(["account-b:7003", "mainnet:account:7003", "account:7004"])(
    "迟到提交或重查结果不进入新身份 %s，也不清新草稿",
    async (identity) => {
      let resolve!: (result: OutcomeOrderReceipt) => void;
      const pending = new Promise<OutcomeOrderReceipt>((done) => {
        resolve = done;
      });
      const first = mount({ execute: () => pending, recheck: () => pending });
      first.runtime.controller.dispatch({ type: "enterPrice", value: "0.5" });
      first.runtime.controller.dispatch({ type: "enterSize", value: "40" });
      const submit = first.runtime.controller.submit("buy");
      const recover = first.runtime.controller.runtime.recoverUnknownOrder();
      const next = mount({ identity });
      next.runtime.controller.dispatch({ type: "enterPrice", value: "0.4" });
      next.runtime.controller.dispatch({ type: "enterSize", value: "50" });
      resolve(FILLED);
      await expect(submit).resolves.toEqual(WITHHELD);
      await expect(recover).resolves.toEqual(WITHHELD);
      expect(outcomeOrderDraftTestDriver.read()).toMatchObject({ price: "0.4", sizeInput: "50" });
      expect(next.runtime.controller.display.getSnapshot().isSubmitting).toBe(false);
    },
  );

  it("写口未装配：可提交草稿也恒禁用（writerNotReady 压过门）", () => {
    const { runtime } = mount({ writerReady: false });
    runtime.controller.dispatch({ type: "enterPrice", value: "0.5" });
    runtime.controller.dispatch({ type: "enterSize", value: "40" });

    const action = runtime.createAction({ side: "buy" }, gate);

    expect(action.disabled).toBe(true);
    expect(runtime.controller.display.getSnapshot().buy.reason).toEqual({
      code: "writerNotReady",
      field: "form",
    });
  });

  it("换身份（市场 / 账户）接管编辑器：清空价与量，方向与 Yes/No 保留", () => {
    const first = mount();
    first.runtime.controller.dispatch({ type: "chooseSide", side: "sell" });
    first.runtime.controller.dispatch({ type: "chooseOutcomeSide", outcomeSide: "no" });
    first.runtime.controller.dispatch({ type: "enterPrice", value: "0.5" });
    first.runtime.controller.dispatch({ type: "enterSize", value: "3" });

    mount({ identity: "account:7004" });

    expect(outcomeOrderDraftTestDriver.read()).toMatchObject({
      side: "sell",
      outcomeSide: "no",
      price: "",
      sizeInput: "",
    });
    // 旧实例已失效：编辑不再落进草稿。
    expect(first.runtime.controller.dispatch({ type: "enterSize", value: "9" })).toBe(false);
    expect(outcomeOrderDraftTestDriver.read().sizeInput).toBe("");
  });
});

describe("OutcomeOrderTicketRuntime 提交回执（SIGLA-1571）", () => {
  it("切 side / outcomeSide 隐藏回执、切回再现；同 submissionId", async () => {
    const { runtime } = mount();
    runtime.controller.dispatch({ type: "enterPrice", value: "0.5" });
    runtime.controller.dispatch({ type: "enterSize", value: "40" });
    await runtime.createAction({ side: "buy" }, gate).run();

    const visible = runtime.visibleSubmission.getState();
    expect(visible).toMatchObject({
      side: "buy",
      outcomeSide: "yes",
      receipt: RESTING,
    });
    const submissionId = visible?.submissionId;
    expect(submissionId).toEqual(expect.any(Number));

    runtime.controller.dispatch({ type: "chooseSide", side: "sell" });
    expect(runtime.visibleSubmission.getState()).toBeNull();

    runtime.controller.dispatch({ type: "chooseSide", side: "buy" });
    expect(runtime.visibleSubmission.getState()?.submissionId).toBe(submissionId);

    runtime.controller.dispatch({ type: "chooseOutcomeSide", outcomeSide: "no" });
    expect(runtime.visibleSubmission.getState()).toBeNull();

    runtime.controller.dispatch({ type: "chooseOutcomeSide", outcomeSide: "yes" });
    expect(runtime.visibleSubmission.getState()?.submissionId).toBe(submissionId);
  });

  it("换身份后新实例回执为空；旧实例可见回执不再更新", async () => {
    const first = mount();
    first.runtime.controller.dispatch({ type: "enterPrice", value: "0.5" });
    first.runtime.controller.dispatch({ type: "enterSize", value: "40" });
    await first.runtime.createAction({ side: "buy" }, gate).run();
    expect(first.runtime.visibleSubmission.getState()?.receipt).toEqual(RESTING);

    const next = mount({ identity: "account:7004" });
    expect(next.runtime.visibleSubmission.getState()).toBeNull();
  });

  it("重查后回执主语不变且是同一 submissionId；分类带原 Yes/No", async () => {
    let unresolved = false;
    let resolve!: (result: OutcomeOrderTicketExecution) => void;
    const recheck = vi.fn(
      () =>
        new Promise<OutcomeOrderTicketExecution>((done) => {
          resolve = done;
        }),
    );
    const { runtime } = mount({
      execute: vi.fn(async (): Promise<OutcomeOrderReceipt> => {
        unresolved = true;
        return UNKNOWN;
      }),
      isUnresolved: () => unresolved,
      recheck,
    });
    runtime.controller.dispatch({ type: "enterPrice", value: "0.5" });
    runtime.controller.dispatch({ type: "enterSize", value: "40" });
    await runtime.createAction({ side: "buy" }, gate).run();

    const before = runtime.visibleSubmission.getState();
    expect(before?.receipt).toEqual(UNKNOWN);
    const submissionId = before?.submissionId;

    const pending = runtime.controller.runtime.recoverUnknownOrder();
    unresolved = false;
    resolve(RESTING);
    await expect(pending).resolves.toEqual(RESTING);

    const after = runtime.visibleSubmission.getState();
    expect(after?.submissionId).toBe(submissionId);
    expect(after).toMatchObject({
      side: "buy",
      outcomeSide: "yes",
      receipt: RESTING,
    });
    expect(recheck).toHaveBeenCalledExactlyOnceWith("buy", "yes");
  });

  it("unavailable（无 cloid）也发 submissionId", async () => {
    const unavailable: OutcomeOrderReceipt = {
      status: "notSent",
      finality: "failed",
      tone: "error",
      code: "notSent",
      params: {},
    };
    const { runtime } = mount({
      execute: vi.fn(async (): Promise<OutcomeOrderReceipt> => unavailable),
    });
    runtime.controller.dispatch({ type: "enterPrice", value: "0.5" });
    runtime.controller.dispatch({ type: "enterSize", value: "40" });
    await runtime.createAction({ side: "buy" }, gate).run();

    expect(runtime.visibleSubmission.getState()).toMatchObject({
      submissionId: expect.any(Number),
      side: "buy",
      outcomeSide: "yes",
      receipt: unavailable,
    });
  });
});
