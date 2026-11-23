/**
 * tradingWriteAction 纯核 —— 折叠与组合的规则本身（React-free，接口即测试面）。
 *
 * 逐个写按钮的 Seam 1 在各 context 的 actions 测试里；本文件只守两条纯判定：
 * `disabled` 的三方优先级，以及跨市场组合子（SIGLA-450）的汇总语义。
 */
import { describe, expect, it, vi } from "vitest";

import {
  abortBlockReason,
  combineTradingWriteActions,
  createTradingWriteAction,
  isWriteActionDisabled,
  type TradingWriteAction,
} from "./tradingWriteAction";

// 折叠工厂只收门 kind（ADR-0108 决策 3：两个布尔量在工厂内还原，调用点拿不到）。
const ready = "Ready" as const;
const needsApproval = "NeedsEnableTrading" as const;
const resolving = "Resolving" as const;

describe("isWriteActionDisabled 的三方优先级", () => {
  it("连表达都不允许（解析中 / 角色不对）⇒ 恒禁用", () => {
    expect(
      isWriteActionDisabled({
        canAttempt: false,
        canSubmit: false,
        isPending: false,
        actionable: true,
      }),
    ).toBe(true);
  });

  it("动作没有目标 ⇒ 禁用，**压过**「门没开时点击开门 UI」", () => {
    expect(
      isWriteActionDisabled({
        canAttempt: true,
        canSubmit: false,
        isPending: false,
        actionable: false,
        unavailable: true,
      }),
    ).toBe(true);
  });

  it("门没开但动作本身成立 ⇒ 不禁用（点击打开连接钱包 / 说明窗）", () => {
    expect(
      isWriteActionDisabled({
        canAttempt: true,
        canSubmit: false,
        isPending: false,
        actionable: true,
      }),
    ).toBe(false);
  });

  it("门没开且输入还没填好 ⇒ 仍不禁用：门才是第一个障碍，不能把门藏起来", () => {
    expect(
      isWriteActionDisabled({
        canAttempt: true,
        canSubmit: false,
        isPending: false,
        actionable: false,
      }),
    ).toBe(false);
  });

  it("门开着：in-flight 或输入非法 ⇒ 禁用", () => {
    expect(
      isWriteActionDisabled({
        canAttempt: true,
        canSubmit: true,
        isPending: true,
        actionable: true,
      }),
    ).toBe(true);
    expect(
      isWriteActionDisabled({
        canAttempt: true,
        canSubmit: true,
        isPending: false,
        actionable: false,
      }),
    ).toBe(true);
  });
});

function action<T>(input: {
  readonly gate: typeof ready | typeof needsApproval | typeof resolving;
  readonly canRun: boolean;
  readonly run?: () => Promise<T>;
  readonly isPending?: boolean;
  readonly unavailable?: boolean;
}): TradingWriteAction<unknown, string> {
  return createTradingWriteAction<unknown, string>({
    gateKind: input.gate,
    guard: () => input.gate === "Ready",
    captureReadiness: undefined,
    verdict: input.canRun
      ? { canRun: true, run: input.run ?? (async () => undefined) }
      : { canRun: false, reason: "blocked", ...(input.unavailable ? { unavailable: true } : {}) },
    isPending: input.isPending ?? false,
  });
}

describe("combineTradingWriteActions（跨市场批量，SIGLA-450）", () => {
  it("还有一个能做就可点；全都做不了才禁用", () => {
    const some = combineTradingWriteActions([
      action({ gate: ready, canRun: false, unavailable: true }),
      action({ gate: ready, canRun: true }),
    ]);
    expect(some.disabled).toBe(false);

    const none = combineTradingWriteActions([
      action({ gate: ready, canRun: false, unavailable: true }),
      action({ gate: ready, canRun: false, unavailable: true }),
    ]);
    expect(none.disabled).toBe(true);
  });

  it("空数组 ⇒ 禁用，run 不跑任何东西", async () => {
    const empty = combineTradingWriteActions([]);
    expect(empty.disabled).toBe(true);
    expect(await empty.run()).toEqual({ ran: false });
  });

  it("任一在飞即 pending", () => {
    const combined = combineTradingWriteActions([
      action({ gate: ready, canRun: true }),
      action({ gate: ready, canRun: true, isPending: true }),
    ]);
    expect(combined.isPending).toBe(true);
  });

  it("run 并发跑所有可跑的子动作，结果逐条汇总（任一失败都看得见）", async () => {
    const first = vi.fn(async () => "perps");
    const second = vi.fn(async () => "spot");
    const combined = combineTradingWriteActions([
      action({ gate: ready, canRun: true, run: first }),
      action({ gate: ready, canRun: true, run: second }),
      action({ gate: ready, canRun: false, unavailable: true }),
    ]);

    const outcome = await combined.run();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({
      ran: true,
      result: [
        { ran: true, result: "perps" },
        { ran: true, result: "spot" },
      ],
    });
  });

  it("门没开：整体不禁用（子动作各自会开门 UI），run 汇报门层原因且一个都没跑起来", async () => {
    const run = vi.fn(async () => "nope");
    const combined = combineTradingWriteActions([
      action({ gate: needsApproval, canRun: true, run }),
      action({ gate: needsApproval, canRun: true, run }),
    ]);
    expect(combined.disabled).toBe(false);
    expect(combined.reason).toEqual({ kind: "gate", gate: "NeedsEnableTrading" });

    const outcome = await combined.run();
    expect(run).not.toHaveBeenCalled();
    expect(outcome).toEqual({
      ran: false,
      reason: { kind: "gate", gate: "NeedsEnableTrading" },
    });
  });

  it("解析中：整体禁用", () => {
    expect(combineTradingWriteActions([action({ gate: resolving, canRun: true })]).disabled).toBe(
      true,
    );
  });
});

describe("createTradingWriteAction 确认后的结局（SIGLA-901）", () => {
  // 用户在确认框表态之后，「被取消」与「确认放行后复核失败」必须是两种形状：前者无声，后者壳要报错。
  const withConfirmStep = (
    overrides: {
      readonly confirm?: boolean;
      readonly preparedCurrent?: boolean;
      readonly readinessCurrent?: boolean;
      readonly guardAfterConfirm?: boolean;
      readonly gateKind?: "Ready" | "NeedsEnableTrading";
    } = {},
  ) => {
    const submit = vi.fn(async () => "submitted");
    let confirmedYet = false;
    const action = createTradingWriteAction<string, string>({
      gateKind: overrides.gateKind ?? ready,
      guard: () => !confirmedYet || overrides.guardAfterConfirm !== false,
      verdict: { canRun: true, run: submit },
      isPending: false,
      captureReadiness: () => ({
        isCurrent: () => overrides.readinessCurrent !== false,
        release: () => undefined,
      }),
      prepare: () => ({
        confirm: async () => {
          confirmedYet = true;
          return overrides.confirm !== false;
        },
        isCurrent: () => overrides.preparedCurrent !== false,
      }),
    });
    return { action, submit };
  };

  it("租约从放行持有到写结局落定（在途写动作计数源，SIGLA-1437）；门挡下的不取租约", async () => {
    let held = 0;
    let finish: (value: string) => void = () => undefined;
    const lease = () => {
      held += 1;
      return { isCurrent: () => true, release: () => (held -= 1) };
    };
    const action = createTradingWriteAction<string, string>({
      gateKind: ready,
      guard: () => true,
      captureReadiness: lease,
      verdict: { canRun: true, run: () => new Promise<string>((resolve) => (finish = resolve)) },
      isPending: false,
    });
    const running = action.run();
    expect(held).toBe(1);
    finish("filled");
    await running;
    expect(held).toBe(0);

    const blocked = createTradingWriteAction<string, string>({
      gateKind: needsApproval,
      guard: () => false,
      captureReadiness: lease,
      verdict: { canRun: true, run: async () => "never" },
      isPending: false,
    });
    await blocked.run();
    expect(held).toBe(0);
  });

  it("用户在确认框取消 ⇒ 裸 ran:false（无 reason，壳保持无声）", async () => {
    const { action, submit } = withConfirmStep({ confirm: false });
    expect(await action.run()).toEqual({ ran: false });
    expect(submit).not.toHaveBeenCalled();
  });

  it("确认后草稿 / runtime 已换代 ⇒ superseded", async () => {
    const { action, submit } = withConfirmStep({ preparedCurrent: false });
    expect(await action.run()).toEqual({ ran: false, reason: { kind: "superseded" } });
    expect(submit).not.toHaveBeenCalled();
  });

  it("确认后账户就绪快照已过期 ⇒ superseded", async () => {
    const { action, submit } = withConfirmStep({ readinessCurrent: false });
    expect(await action.run()).toEqual({ ran: false, reason: { kind: "superseded" } });
    expect(submit).not.toHaveBeenCalled();
  });

  it("确认后门仍开但复核守卫不放行（runtime 失效等非门原因）⇒ superseded，不冒充门臂", async () => {
    const { action, submit } = withConfirmStep({ guardAfterConfirm: false });
    expect(await action.run()).toEqual({ ran: false, reason: { kind: "superseded" } });
    expect(submit).not.toHaveBeenCalled();
  });

  // 确认前后可翻转的门 / 裁决：`flip()` 在 confirm 里调用，模拟确认窗开着的那几秒里实时状态变了。
  const withLiveFlip = (opts: { readonly confirmationRequested?: boolean } = {}) => {
    let flipped = false;
    const submit = vi.fn(async () => "submitted");
    const state = { gateClosesOnFlip: false, verdictBlocksOnFlip: false };
    const action = createTradingWriteAction<string, string>({
      get gateKind() {
        return flipped && state.gateClosesOnFlip ? needsApproval : ready;
      },
      guard: () => !(flipped && state.gateClosesOnFlip),
      captureReadiness: undefined,
      get verdict() {
        return flipped && state.verdictBlocksOnFlip
          ? ({ canRun: false, reason: "balanceChanged" } as const)
          : ({ canRun: true, run: submit } as const);
      },
      isPending: false,
      prepare: () => ({
        confirm: async () => {
          flipped = true;
          return true;
        },
        isCurrent: () => true,
        ...(opts.confirmationRequested === undefined
          ? {}
          : { confirmationRequested: () => opts.confirmationRequested === true }),
      }),
    });
    return { action, state, submit };
  };

  it("确认后门真的关了 ⇒ superseded 带 gate cause（guard 已自己开出门 UI）", async () => {
    const { action, state, submit } = withLiveFlip();
    state.gateClosesOnFlip = true;
    expect(await action.run()).toEqual({
      ran: false,
      reason: { kind: "superseded", cause: { kind: "gate", gate: needsApproval } },
    });
    expect(submit).not.toHaveBeenCalled();
  });

  it("确认后裁决翻转为不可提交 ⇒ superseded 带 action cause", async () => {
    const { action, state, submit } = withLiveFlip();
    state.verdictBlocksOnFlip = true;
    expect(await action.run()).toEqual({
      ran: false,
      reason: { kind: "superseded", cause: { kind: "action", reason: "balanceChanged" } },
    });
    expect(submit).not.toHaveBeenCalled();
  });

  it("确认前被门拦 ⇒ 仍是 gate 臂，不是 superseded", async () => {
    const submit = vi.fn(async () => "submitted");
    // guard 在确认前就不放行：不会走到确认环节。
    const blocked = createTradingWriteAction<string, string>({
      gateKind: needsApproval,
      guard: () => false,
      captureReadiness: undefined,
      verdict: { canRun: true, run: submit },
      isPending: false,
      prepare: () => ({ confirm: async () => true, isCurrent: () => true }),
    });
    expect(await blocked.run()).toEqual({
      ran: false,
      reason: { kind: "gate", gate: needsApproval },
    });
    expect(submit).not.toHaveBeenCalled();
  });

  it("确认前裁决不可提交 ⇒ 仍是 action 臂，确认窗根本没开", async () => {
    const confirm = vi.fn(async () => true);
    const action = createTradingWriteAction<string, string>({
      gateKind: ready,
      guard: () => true,
      captureReadiness: undefined,
      verdict: { canRun: false, reason: "sizeBelowMin" },
      isPending: false,
      prepare: () => ({ confirm, isCurrent: () => true }),
    });
    expect(await action.run()).toEqual({
      ran: false,
      reason: { kind: "action", reason: "sizeBelowMin" },
    });
    expect(confirm).not.toHaveBeenCalled();
  });

  it("没开过确认窗（confirmBeforeOrder=false）时裁决不可提交 ⇒ 原 action 臂，不是 superseded", async () => {
    const { action, state } = withLiveFlip({ confirmationRequested: false });
    state.verdictBlocksOnFlip = true;
    expect(await action.run()).toEqual({
      ran: false,
      reason: { kind: "action", reason: "balanceChanged" },
    });
  });

  it("没开过确认窗时门真关了 ⇒ 原 gate 臂，不是 superseded", async () => {
    const { action, state } = withLiveFlip({ confirmationRequested: false });
    state.gateClosesOnFlip = true;
    expect(await action.run()).toEqual({
      ran: false,
      reason: { kind: "gate", gate: needsApproval },
    });
  });

  it("确认后一切仍成立 ⇒ 真提交", async () => {
    const { action, submit } = withConfirmStep();
    expect(await action.run()).toEqual({ ran: true, result: "submitted" });
    expect(submit).toHaveBeenCalledOnce();
  });
});

describe("abortBlockReason", () => {
  it("确认前的拦截原样透传，superseded 取 cause，无 cause / 取消为 undefined", () => {
    expect(abortBlockReason<string>({ kind: "action", reason: "x" })).toEqual({
      kind: "action",
      reason: "x",
    });
    expect(
      abortBlockReason<string>({
        kind: "superseded",
        cause: { kind: "gate", gate: needsApproval },
      }),
    ).toEqual({ kind: "gate", gate: needsApproval });
    expect(abortBlockReason<string>({ kind: "superseded" })).toBeUndefined();
    expect(abortBlockReason<string>(undefined)).toBeUndefined();
  });
});
