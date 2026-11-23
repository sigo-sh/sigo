import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";

import { DATA_ONLY_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import {
  OrderTicketRuntime,
  requireOrderConfirmation,
  type OrderTicketResolution,
  type OrderTicketRuntimeInput,
  type OrderTicketRuntimeSpec,
  type OrderTicketWriteActionInput,
} from "./OrderTicketRuntime";
import type { OrderTicketSide } from "./types";

/** 最小市场：草稿只有方向与数量；数量为空 = 不可提交。 */
interface Draft {
  readonly side: OrderTicketSide;
  readonly size: string;
}
type Attempted = Readonly<Record<OrderTicketSide, boolean>>;
type Intent =
  | { readonly type: "chooseSide"; readonly side: OrderTicketSide }
  | { readonly type: "enterSize"; readonly value: string }
  | { readonly type: "clearAfterSubmit" };
type Outcome = { readonly status: "accepted" } | { readonly status: "rejected" };

interface Types {
  readonly draft: Draft;
  readonly attempted: Attempted;
  readonly received: { readonly market: string; readonly writerReady: boolean };
  readonly intent: Intent;
  readonly dispatchOutcome: { readonly changed: boolean };
  readonly fields: Draft;
  readonly code: "missingSize" | "writerNotReady";
  readonly field: "size";
  readonly footer: null;
  readonly confirmation: string;
  readonly vars: { readonly side: OrderTicketSide; readonly size: string };
  readonly outcome: Outcome;
  readonly payload: { readonly side: OrderTicketSide; readonly confirmation: string };
}

const NOT_ATTEMPTED: Attempted = { buy: false, sell: false };
const INITIAL: Draft = { side: "buy", size: "" };
const state = createStore(() => ({
  draft: INITIAL,
  attempted: NOT_ATTEMPTED,
  market: null as string | null,
}));

function reduce(draft: Draft, intent: Intent): Draft {
  switch (intent.type) {
    case "chooseSide":
      return intent.side === draft.side ? draft : { ...draft, side: intent.side };
    case "enterSize":
      return { ...draft, size: intent.value };
    case "clearAfterSubmit":
      return { ...draft, size: "" };
  }
}

const spec: OrderTicketRuntimeSpec<Types> = {
  slot: { active: undefined },
  editor: {
    subscribe: (listener) => state.subscribe(listener),
    readDraft: () => state.getState().draft,
    project: (received, foreign) => {
      const current = state.getState();
      if (foreign || current.market !== received.market)
        return { draft: { ...current.draft, size: "" }, attempted: NOT_ATTEMPTED };
      return { draft: current.draft, attempted: current.attempted };
    },
    resetForIdentity: () =>
      state.setState({ draft: { ...state.getState().draft, size: "" }, attempted: NOT_ATTEMPTED }),
    synchronize: (received) => {
      if (state.getState().market === received.market) return;
      state.setState({
        market: received.market,
        draft: { ...state.getState().draft, size: "" },
        attempted: NOT_ATTEMPTED,
      });
    },
    dispatch: (intent) => {
      const before = state.getState().draft;
      const draft = reduce(before, intent);
      if (draft !== before) state.setState({ draft });
      return { changed: draft !== before };
    },
    unchanged: { changed: false },
    markAttempted: (side) =>
      state.setState({ attempted: { ...state.getState().attempted, [side]: true } }),
    clearAttempt: (side) =>
      state.setState({ attempted: { ...state.getState().attempted, [side]: false } }),
  },
  isAccepted: (outcome) => outcome.status === "accepted",
  clearDraftOnAccept: true,
  confirmPayload: ({ side, verdict }) => ({
    side,
    confirmation: requireOrderConfirmation(verdict.confirmation),
  }),
  isUnavailable: (reason) => reason.code === "writerNotReady",
};

function resolve(received: Types["received"], draft: Draft): OrderTicketResolution<Types> {
  const side = (which: OrderTicketSide) => {
    const base = {
      feedback: new Map(),
      formFeedback: [],
      footer: null,
      maxSize: new BigNumber(10),
    };
    if (!received.writerReady)
      return {
        ...base,
        canSubmit: false as const,
        button: "unavailable" as const,
        reason: { code: "writerNotReady" as const, field: "form" as const },
        confirmation: null,
      };
    if (draft.size === "")
      return {
        ...base,
        canSubmit: false as const,
        button: "attemptable" as const,
        reason: { code: "missingSize" as const, field: "size" as const },
        confirmation: null,
      };
    return {
      ...base,
      canSubmit: true as const,
      button: "ready" as const,
      reason: null,
      confirmation: `${which} ${draft.size}`,
      vars: { side: which, size: draft.size },
    };
  };
  const buy = side("buy");
  const sell = side("sell");
  const attemptOf = (verdict: ReturnType<typeof side>) =>
    verdict.canSubmit ? null : { issue: verdict.reason, focus: verdict.reason.field };
  return {
    fields: draft,
    buy,
    sell,
    attempts: { buy: attemptOf(buy), sell: attemptOf(sell) },
  };
}

function runtime(
  overrides: Partial<OrderTicketRuntimeInput<Types>> & { readonly writerReady?: boolean } = {},
) {
  const { writerReady = true, ...input } = overrides;
  return new OrderTicketRuntime<Types>(
    spec,
    {
      identity: "account:BTC",
      read: () => ({ market: "BTC", writerReady }),
      execute: async () => ({ status: "accepted" }),
      ...input,
    },
    { resolve },
  );
}

function createWriteAction<Result>(input: OrderTicketWriteActionInput<"Ready", Result, unknown>) {
  return {
    input,
    run: async () => {
      if (!input.guard()) return { ran: false as const };
      const before = input.verdict;
      if (!before.canRun) return { ran: false as const, reason: { kind: "action" as const } };
      if (input.pending && !input.pending.acquire()) return { ran: false as const };
      try {
        const prepared = input.prepare?.();
        if (prepared && (!(await prepared.confirm()) || !prepared.isCurrent()))
          return { ran: false as const };
        const after = input.verdict;
        if (!after.canRun) return { ran: false as const, reason: { kind: "action" as const } };
        return { ran: true as const, result: await after.run() };
      } finally {
        input.pending?.release();
      }
    },
  };
}

class TestRuntime extends OrderTicketRuntime<Types> {
  action(
    side: OrderTicketSide,
    factory: typeof createWriteAction = createWriteAction,
    requestConfirmation?: () => Promise<boolean>,
  ) {
    return this.composePlaceOrderAction(
      {
        side,
        confirmBeforeOrder: requestConfirmation !== undefined,
        requestConfirmation: requestConfirmation ?? (async () => true),
      },
      { gateKind: "Ready" as const, guard: () => true },
      undefined,
      factory,
    );
  }
}

afterEach(() => {
  state.setState({ draft: INITIAL, attempted: NOT_ATTEMPTED, market: null });
  spec.slot.active = undefined;
});

it("同一时刻只有一个实例编辑草稿：后接管者让前者的编辑与提交失效", async () => {
  const first = runtime();
  first.activate();
  first.dispatch({ type: "enterSize", value: "1" });
  const second = runtime({
    identity: "account:ETH",
    read: () => ({ market: "BTC", writerReady: true }),
  });
  // 首次发布只投影本身份草稿，不写全局状态。
  expect(second.read().fields.size).toBe("");
  expect(state.getState().draft.size).toBe("1");
  second.activate();
  expect(state.getState().draft.size).toBe("");
  expect(first.dispatch({ type: "enterSize", value: "9" })).toEqual({ changed: false });
  await expect(first.submit("buy")).rejects.toThrow("Order runtime is unavailable");
});

it("同身份重建共享提交所有权：旧实例的在飞提交仍挡住新实例", async () => {
  let finish: (outcome: Outcome) => void = () => undefined;
  const execute = () => new Promise<Outcome>((resolve) => (finish = resolve));
  const first = runtime({ execute });
  first.activate();
  first.dispatch({ type: "enterSize", value: "1" });
  const pending = first.submit("buy");
  const second = runtime();
  expect(second.status).toBe(first.status);
  second.activate();
  expect(second.controller.display.getSnapshot().isPending).toBe(true);
  await expect(second.submit("buy")).rejects.toThrow("Order runtime is unavailable");
  finish({ status: "accepted" });
  await pending;
  expect(second.status.getState().pending).toBe(false);
});

it("同身份串换会话代次：草稿保留，提交所有权不沿用", async () => {
  let finish: (outcome: Outcome) => void = () => undefined;
  const execute = () => new Promise<Outcome>((resolve) => (finish = resolve));
  const first = runtime({ execute, identityGeneration: {} });
  first.activate();
  first.dispatch({ type: "enterSize", value: "1" });
  const pending = first.submit("buy");
  // 会话瞬时复核（如主题切换引发的身份重算）：同一交易账户与市场，只换代次。
  const second = runtime({ identityGeneration: {} });
  expect(second.read().fields.size).toBe("1");
  expect(second.status).not.toBe(first.status);
  second.activate();
  expect(state.getState().draft.size).toBe("1");
  expect(second.controller.display.getSnapshot().isPending).toBe(false);
  expect(first.dispatch({ type: "enterSize", value: "9" })).toEqual({ changed: false });
  finish({ status: "accepted" });
  await pending;
  // 旧代次的受理不能清新代次的草稿。
  expect(state.getState().draft.size).toBe("1");
});

it("A→B→A：换账户重置草稿，回到 A 不复活 A 的在飞提交", async () => {
  let finish: (outcome: Outcome) => void = () => undefined;
  const execute = () => new Promise<Outcome>((resolve) => (finish = resolve));
  const a1 = runtime({ execute, identityGeneration: {} });
  a1.activate();
  a1.dispatch({ type: "enterSize", value: "1" });
  const pending = a1.submit("buy");
  const b = runtime({ identity: "other:BTC", identityGeneration: {} });
  b.activate();
  expect(state.getState().draft.size).toBe("");
  b.dispatch({ type: "enterSize", value: "2" });
  const a2 = runtime({ identityGeneration: {} });
  expect(a2.read().fields.size).toBe("");
  a2.activate();
  expect(state.getState().draft.size).toBe("");
  expect(a2.controller.display.getSnapshot().isPending).toBe(false);
  a2.dispatch({ type: "enterSize", value: "3" });
  finish({ status: "accepted" });
  await pending;
  // A1 的迟到受理不清 A2 的草稿，也不占用 A2 的提交所有权。
  expect(state.getState().draft.size).toBe("3");
  expect(a2.status.getState().pending).toBe(false);
});

it("对不可提交草稿提交 = 置尝试位并返回 blocked，不调执行口", async () => {
  const execute = vi.fn(async (): Promise<Outcome> => ({ status: "accepted" }));
  const ticket = runtime({ execute });
  ticket.activate();
  await expect(ticket.submit("sell")).resolves.toEqual({
    status: "blocked",
    reason: "missingSize",
  });
  expect(state.getState().attempted).toEqual({ buy: false, sell: true });
  expect(execute).not.toHaveBeenCalled();
});

it("受理后清尝试位；草稿未被改动才清空输入", async () => {
  const ticket = runtime();
  ticket.activate();
  ticket.dispatch({ type: "enterSize", value: "2" });
  state.setState({ attempted: { buy: true, sell: false } });
  await ticket.submit("buy");
  expect(state.getState().attempted.buy).toBe(false);
  expect(state.getState().draft.size).toBe("");

  let finish: (outcome: Outcome) => void = () => undefined;
  const slow = runtime({ execute: () => new Promise((resolve) => (finish = resolve)) });
  slow.activate();
  slow.dispatch({ type: "enterSize", value: "3" });
  const pending = slow.submit("buy");
  slow.dispatch({ type: "enterSize", value: "4" });
  finish({ status: "accepted" });
  await pending;
  expect(state.getState().draft.size).toBe("4");
});

it("受理迟到于身份失效：只清尝试位，不清草稿", async () => {
  let current = true;
  let finish: (outcome: Outcome) => void = () => undefined;
  const ticket = runtime({
    isIdentityCurrent: () => current,
    execute: () => new Promise((resolve) => (finish = resolve)),
  });
  ticket.activate();
  ticket.dispatch({ type: "enterSize", value: "2" });
  state.setState({ attempted: { buy: true, sell: false } });
  const pending = ticket.submit("buy");
  current = false;
  finish({ status: "accepted" });
  await pending;
  expect(state.getState().attempted.buy).toBe(false);
  expect(state.getState().draft.size).toBe("2");
});

it("隐藏实例不发布展示，恢复显示时读最新；数据需求保持", () => {
  const retained = vi.fn();
  const ticket = runtime({ retainInputs: () => retained });
  ticket.setDemand(DATA_ONLY_MARKET_DATA_DEMAND);
  ticket.activate();
  expect(spec.slot.active).toBeUndefined();
  ticket.setDemand({ display: true, data: true });
  expect(spec.slot.active).toBe(ticket);
  ticket.dispatch({ type: "enterSize", value: "5" });
  expect(ticket.controller.display.getSnapshot().fields.size).toBe("5");
});

it("输入引用不变直接命中缓存；等值重算保持引用（含逐字段反馈 Map）", () => {
  const received = { market: "BTC", writerReady: true };
  const resolver = vi.fn(resolve);
  const cached = new OrderTicketRuntime<Types>(
    spec,
    {
      identity: "account:BTC",
      read: () => received,
      execute: async () => ({ status: "accepted" }),
    },
    { resolve: resolver },
  );
  cached.activate();
  const calls = resolver.mock.calls.length;
  cached.read();
  expect(resolver.mock.calls.length).toBe(calls);

  // 每次读都给新的接收层对象：缓存不命中，但重算出的等值裁决沿用上一份引用。
  const ticket = runtime();
  ticket.activate();
  const first = ticket.read();
  const again = ticket.read();
  expect(again).toBe(first);
  expect(again.buy.feedback).toBe(first.buy.feedback);
});

it("写动作：不可提交的点击置尝试位；写口未就绪恒不可用", async () => {
  const ticket = new TestRuntime(
    spec,
    {
      identity: "account:BTC",
      read: () => ({ market: "BTC", writerReady: true }),
      execute: async () => ({ status: "accepted" }),
    },
    { resolve },
  );
  ticket.activate();
  const blocked = ticket.action("buy");
  expect(blocked.input.verdict).toMatchObject({ canRun: false, attemptable: true });
  await blocked.run();
  expect(state.getState().attempted.buy).toBe(true);

  const offline = new TestRuntime(
    spec,
    {
      identity: "account:BTC",
      read: () => ({ market: "BTC", writerReady: false }),
      execute: async () => ({ status: "accepted" }),
    },
    { resolve },
  );
  offline.activate();
  expect(offline.action("sell").input.verdict).toMatchObject({ canRun: false, unavailable: true });
});

it("写动作：确认载荷在 prepare 冻结并随结果返回，执行用读裁决时的 vars", async () => {
  const ticket = new TestRuntime(
    spec,
    {
      identity: "account:BTC",
      read: () => ({ market: "BTC", writerReady: true }),
      // 回执由内核执行口产出；带上 vars 以断言执行用的是读裁决时那一份。
      execute: async (vars) => ({ status: "accepted", vars }),
    },
    { resolve },
  );
  ticket.activate();
  ticket.dispatch({ type: "enterSize", value: "7" });
  const outcome = await ticket.action("sell").run();
  expect(outcome).toEqual({
    ran: true,
    result: {
      status: "accepted",
      vars: { side: "sell", size: "7" },
      attempt: { side: "sell", confirmation: "sell 7" },
    },
  });
  expect(state.getState().draft).toEqual({ side: "sell", size: "" });
});

it("确认后被裁决拦下（superseded.cause=action）同样置尝试位；无 cause / gate cause 不置", async () => {
  const supersededWith = (cause?: { kind: "action" | "gate" }) =>
    ((input: OrderTicketWriteActionInput<"Ready", unknown, unknown>) => ({
      input,
      run: async () => ({
        ran: false as const,
        reason: { kind: "superseded" as const, ...(cause ? { cause } : {}) },
      }),
    })) as typeof createWriteAction;
  const ticket = new TestRuntime(
    spec,
    {
      identity: "account:BTC",
      read: () => ({ market: "BTC", writerReady: true }),
      execute: async () => ({ status: "accepted" }),
    },
    { resolve },
  );
  ticket.activate();

  await ticket.action("sell", supersededWith()).run();
  await ticket.action("sell", supersededWith({ kind: "gate" })).run();
  expect(state.getState().attempted).toEqual({ buy: false, sell: false });

  await ticket.action("sell", supersededWith({ kind: "action" })).run();
  expect(state.getState().attempted).toEqual({ buy: false, sell: true });
});

// 回归护栏（SIGLA-902，现行代码 testnet 5/5 未复现）：确认窗口期间用户没动单 ⇒ 复核放行。
// 确认 sheet 盖屏（display:false）与行情 tick 都不得让 prepare 时的票据判过期；只有用户真改了单
// 才作废（ADR-0108 复核的本意）。永续 / 现货 / Outcome 共用本 runtime，一处锁住。
describe("确认窗口内的复核：盖屏与行情 tick 不误判过期", () => {
  function confirmingTicket() {
    let inputsListener: (() => void) | undefined;
    const execute = vi.fn(async () => ({ status: "accepted" as const }));
    const ticket = new TestRuntime(
      spec,
      {
        identity: "account:BTC",
        read: () => ({ market: "BTC", writerReady: true }),
        subscribeInputs: (listener) => {
          inputsListener = listener;
          return () => {
            inputsListener = undefined;
          };
        },
        execute,
      },
      { resolve },
    );
    ticket.setDemand({ display: true, data: true });
    ticket.activate();
    ticket.dispatch({ type: "enterSize", value: "3" });
    return { ticket, execute, tick: () => inputsListener?.() };
  }

  it("确认 sheet 盖屏 + 行情 tick、用户未改单 ⇒ 确认后照常执行", async () => {
    const { ticket, execute, tick } = confirmingTicket();
    const outcome = await ticket
      .action("buy", createWriteAction, async () => {
        ticket.setDemand(DATA_ONLY_MARKET_DATA_DEMAND);
        tick();
        ticket.read();
        tick();
        ticket.setDemand({ display: true, data: true });
        return true;
      })
      .run();
    expect(outcome).toMatchObject({ ran: true, result: { status: "accepted" } });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("确认期间用户改了单 ⇒ 判过期、不执行", async () => {
    const { ticket, execute } = confirmingTicket();
    const outcome = await ticket
      .action("buy", createWriteAction, async () => {
        ticket.dispatch({ type: "enterSize", value: "4" });
        return true;
      })
      .run();
    expect(outcome).toEqual({ ran: false });
    expect(execute).not.toHaveBeenCalled();
  });
});
