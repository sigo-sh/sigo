import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, renderHook } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  TradingWriteReceiptStatus,
  UnresolvedWriteAttemptControl,
  WriteRunOutcome,
} from "@sigla/account";

import {
  useConfirmationWriteSurface,
  useWriteSurfaceLifecycle,
  type UnresolvableWriteAction,
} from "./useWriteSurfaceLifecycle";

const toastMocks = vi.hoisted(() => ({
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("@sigla/uikit/ui/sonner", () => ({ toast: toastMocks }));

const withI18n = ({ children }: { readonly children: ReactNode }) => (
  <I18nProvider i18n={i18n}>{children}</I18nProvider>
);

type Receipt = { readonly status: TradingWriteReceiptStatus; readonly attempt?: Payload };
type Payload = { readonly side: "buy"; readonly value: string };
type Outcome = WriteRunOutcome<Receipt, string>;

const payload: Payload = { side: "buy", value: "1" };

function control(isUnresolved = false): UnresolvedWriteAttemptControl {
  return { isUnresolved, register: vi.fn(), resolve: vi.fn() };
}

function action(
  run: () => Promise<Outcome>,
  unresolved: UnresolvedWriteAttemptControl = control(),
): UnresolvableWriteAction<Receipt, string> {
  return { disabled: false, isPending: false, run, unresolved };
}

const ran = (status: TradingWriteReceiptStatus): Outcome => ({ ran: true, result: { status } });

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});
beforeEach(() => {
  vi.clearAllMocks();
});

// 面在 run() 之前已开着（平仓 / 反手 / outcome 平仓弹窗）：回执 → 呈现。
describe("useWriteSurfaceLifecycle", () => {
  function renderLifecycle(unresolved?: UnresolvedWriteAttemptControl) {
    const close = vi.fn();
    const hook = renderHook(
      (props: { unresolved?: UnresolvedWriteAttemptControl }) =>
        useWriteSurfaceLifecycle({ phase: null, close, ...props }),
      { initialProps: unresolved ? { unresolved } : {}, wrapper: withI18n },
    );
    return { ...hook, close };
  }

  it.each([
    { status: "accepted" as const, closed: true, state: "idle" },
    { status: "notSent" as const, closed: false, state: "notSent" },
    { status: "rejected" as const, closed: false, state: "rejected" },
    { status: "unknown" as const, closed: false, state: "unknown" },
  ])("回执 $status ⇒ 关面=$closed、呈现 $state", async ({ status, closed, state }) => {
    const { result, close } = renderLifecycle();
    const present = vi.fn();

    await act(async () => {
      await result.current.run(
        action(() => Promise.resolve(ran(status))),
        { present },
      );
    });

    expect(present).toHaveBeenCalledExactlyOnceWith({ status });
    expect(close).toHaveBeenCalledTimes(closed ? 1 : 0);
    expect(result.current.state).toBe(state);
    expect(result.current.isLocked).toBe(status === "unknown");
  });

  // ADR-0204：锁住在内核，关窗重开（hook 重挂）后照样是 verify 态；「我已核实」解除并关面。
  it("重开时写目标仍有未决尝试 ⇒ verify 态；我已核实 = resolve + 关面", () => {
    const unresolved = control(true);
    const { result, close } = renderLifecycle(unresolved);

    expect(result.current.state).toBe("unknown");
    expect(result.current.isLocked).toBe(true);

    act(() => {
      result.current.markVerified();
    });
    expect(unresolved.resolve).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it("后台回读得出结论（内核解锁）⇒ 退出 verify 态", async () => {
    const { result, rerender } = renderLifecycle(control(false));
    await act(async () => {
      await result.current.run(
        action(() => Promise.resolve(ran("unknown"))),
        { present: vi.fn() },
      );
    });
    rerender({ unresolved: control(true) });
    expect(result.current.state).toBe("unknown");

    rerender({ unresolved: control(false) });
    expect(result.current.state).toBe("idle");
    expect(result.current.isLocked).toBe(false);
  });

  it.each([
    { gate: "WrongRole" as const, tone: "error" as const },
    { gate: "Resolving" as const, tone: "info" as const },
    { gate: "NeedsEnableTrading" as const, tone: null },
  ])("门挡下 $gate ⇒ 关面（门 UI 由 run() 打开），提示档 $tone", async ({ gate, tone }) => {
    const { result, close } = renderLifecycle();

    await act(async () => {
      await result.current.run(
        action(() => Promise.resolve({ ran: false, reason: { kind: "gate", gate } })),
        { present: vi.fn() },
      );
    });

    expect(close).toHaveBeenCalledOnce();
    const toasted = [toastMocks.error, toastMocks.info, toastMocks.warning].filter(
      (fn) => fn.mock.calls.length > 0,
    );
    expect(toasted).toEqual(tone === null ? [] : [toastMocks[tone]]);
  });

  it("被未决尝试锁住 ⇒ 不关面，warning toast 带「我已核实」解除入口", async () => {
    const unresolved = control(true);
    const { result, close } = renderLifecycle();

    await act(async () => {
      await result.current.run(
        action(
          () =>
            Promise.resolve({
              ran: false,
              reason: { kind: "action", reason: "unresolvedAttempt" },
            }),
          unresolved,
        ),
        { present: vi.fn() },
      );
    });

    expect(close).not.toHaveBeenCalled();
    expect(toastMocks.warning).toHaveBeenCalledOnce();
    const [, options] = toastMocks.warning.mock.calls[0] as [
      string,
      { action: { label: string; onClick: () => void } },
    ];
    expect(options.action.label).toBe("I've verified");
    options.action.onClick();
    expect(unresolved.resolve).toHaveBeenCalledOnce();
  });

  it("其余动作侧拦截无声（由入口亮逐格反馈）", async () => {
    const { result, close } = renderLifecycle();
    await act(async () => {
      await result.current.run(
        action(() =>
          Promise.resolve({ ran: false, reason: { kind: "action", reason: "invalidPrice" } }),
        ),
        { present: vi.fn() },
      );
    });
    expect(close).not.toHaveBeenCalled();
    expect(toastMocks.warning).not.toHaveBeenCalled();
    expect(toastMocks.error).not.toHaveBeenCalled();
  });
});

// 面 = run() 内部请求的确认窗（下单票 / 快捷单）。
describe("useConfirmationWriteSurface", () => {
  function confirmingAction(
    settle: (confirmed: boolean) => Outcome,
    request: { current: (() => Promise<boolean>) | undefined },
    unresolved?: UnresolvedWriteAttemptControl,
  ) {
    return action(async () => settle((await request.current?.()) ?? false), unresolved);
  }

  function renderSurface() {
    const request: { current: (() => Promise<boolean>) | undefined } = { current: undefined };
    const hook = renderHook(
      ({ phase }: { phase: "confirming" | "reconciling" | null }) => {
        const surface = useConfirmationWriteSurface<Payload>(phase);
        request.current = () => surface.requestConfirmation(payload);
        return surface;
      },
      {
        initialProps: { phase: null as "confirming" | "reconciling" | null },
        wrapper: withI18n,
      },
    );
    return { ...hook, request };
  }

  async function runConfirmed(
    hook: ReturnType<typeof renderSurface>,
    write: UnresolvableWriteAction<Receipt, string>,
    onClose = vi.fn(),
  ) {
    let pending: Promise<unknown> | undefined;
    act(() => {
      pending = hook.result.current.run(write, {
        present: vi.fn(),
        attemptedPayloadOf: () => payload,
        onClose,
      });
    });
    await act(async () => {
      hook.result.current.confirm();
      await pending;
    });
    return onClose;
  }

  it("确认后 accepted ⇒ 关窗并跑入口收尾", async () => {
    const hook = renderSurface();
    const onClose = await runConfirmed(
      hook,
      confirmingAction((ok) => (ok ? ran("accepted") : { ran: false }), hook.request),
    );
    expect(hook.result.current.pending).toBeNull();
    expect(hook.result.current.state).toBe("idle");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each(["notSent", "rejected"] as const)("确认后 %s ⇒ 留窗可重提", async (status) => {
    const hook = renderSurface();
    const onClose = await runConfirmed(
      hook,
      confirmingAction((ok) => (ok ? ran(status) : { ran: false }), hook.request),
    );
    expect(hook.result.current.pending).toEqual(payload);
    expect(hook.result.current.state).toBe(status);
    expect(onClose).not.toHaveBeenCalled();
  });

  // SIGLA-901 / SIGLA-1177：放行后复核作废（含门 / 裁决 cause）⇒ 关窗并报错。
  it.each([
    { kind: "superseded" as const },
    { kind: "superseded" as const, cause: { kind: "action" as const, reason: "balanceChanged" } },
  ])("确认后作废 ⇒ 关窗 + error toast", async (reason) => {
    const hook = renderSurface();
    await runConfirmed(
      hook,
      confirmingAction((ok) => (ok ? { ran: false, reason } : { ran: false }), hook.request),
    );
    expect(hook.result.current.pending).toBeNull();
    expect(toastMocks.error).toHaveBeenCalledExactlyOnceWith(
      "Order not submitted: market or account changed. Please review and confirm again.",
      undefined,
    );
  });

  // 放行后门真关了：窗关掉报「已作废」，并按门档补提示（门 UI 已由 run() 打开）。
  it("确认后作废且 cause=门 ⇒ 作废提示 + 门档提示", async () => {
    const hook = renderSurface();
    const reason = {
      kind: "superseded" as const,
      cause: { kind: "gate" as const, gate: "WrongRole" as const },
    };
    await runConfirmed(
      hook,
      confirmingAction((ok) => (ok ? { ran: false, reason } : { ran: false }), hook.request),
    );
    expect(hook.result.current.pending).toBeNull();
    expect(toastMocks.error.mock.calls.map(([message]) => message)).toEqual([
      "Order not submitted: market or account changed. Please review and confirm again.",
      "Switch to your master wallet",
    ]);
  });

  // 确认前被拦不关窗：那时窗属于另一笔在途 run（双击）。
  it("确认前门挡下 ⇒ 不关另一笔在途的确认窗", async () => {
    const hook = renderSurface();
    act(() => {
      void hook.result.current.requestConfirmation(payload);
    });
    await act(async () => {
      await hook.result.current.run(
        action(() =>
          Promise.resolve({ ran: false, reason: { kind: "gate", gate: "NeedsEnableTrading" } }),
        ),
        { present: vi.fn(), attemptedPayloadOf: () => payload },
      );
    });
    expect(hook.result.current.pending).toEqual(payload);
  });

  it("直发 unknown ⇒ 保留本次尝试载荷并锁；我已核实 = 解除该笔写目标并关窗", async () => {
    const hook = renderSurface();
    const unresolved = control();
    await act(async () => {
      await hook.result.current.run(
        action(
          () => Promise.resolve({ ran: true, result: { status: "unknown", attempt: payload } }),
          unresolved,
        ),
        { present: vi.fn(), attemptedPayloadOf: (receipt) => receipt.attempt ?? null },
      );
    });
    expect(hook.result.current.pending).toBe(payload);
    expect(hook.result.current.state).toBe("unknown");
    expect(hook.result.current.isLocked).toBe(true);

    act(() => {
      hook.result.current.markVerified();
    });
    expect(unresolved.resolve).toHaveBeenCalledOnce();
    expect(hook.result.current.pending).toBeNull();
    expect(hook.result.current.state).toBe("idle");
  });

  it("用户在确认窗取消 ⇒ 无 toast", async () => {
    const hook = renderSurface();
    let pending: Promise<unknown> | undefined;
    act(() => {
      pending = hook.result.current.run(
        confirmingAction((ok) => (ok ? ran("accepted") : { ran: false }), hook.request),
        { present: vi.fn(), attemptedPayloadOf: () => payload },
      );
    });
    await act(async () => {
      hook.result.current.dismiss();
      await pending;
    });
    expect(hook.result.current.pending).toBeNull();
    expect(toastMocks.error).not.toHaveBeenCalled();
  });

  it("提交相位优先于落定态", async () => {
    const hook = renderSurface();
    await act(async () => {
      await hook.result.current.run(
        action(() => Promise.resolve(ran("rejected"))),
        { present: vi.fn(), attemptedPayloadOf: () => payload },
      );
    });
    hook.rerender({ phase: "reconciling" });
    expect(hook.result.current.state).toBe("reconciling");
  });
});
