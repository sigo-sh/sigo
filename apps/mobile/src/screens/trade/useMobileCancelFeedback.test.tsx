// 撤单 / 批量撤单 / 终止 TWAP 三条反馈通道的触觉接线（SIGLA-641）。
// 只钉「哪个分支震哪一档」，文案本身归既有的 toast 断言。
import { act } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TradingWriteAction } from "@sigla/account";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  notify: vi.fn(),
  hapticSuccess: vi.fn(),
  hapticError: vi.fn(),
}));

vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    i18n: { _: (descriptor: { message?: string; id?: string }) => descriptor.message ?? "" },
  }),
}));
vi.mock("../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../platform/haptics/haptics", () => ({
  hapticSuccess: mocks.hapticSuccess,
  hapticError: mocks.hapticError,
}));

const { useMobileCancelFeedback } = await import("./useMobileCancelFeedback");

type MobileWriteAction = TradingWriteAction<unknown, string>;

function mountFeedback() {
  let api: ReturnType<typeof useMobileCancelFeedback> | undefined;
  function Probe() {
    api = useMobileCancelFeedback();
    return null;
  }
  const renderer = createRoot();
  act(() => renderer.render(<Probe />));
  if (api === undefined) throw new Error("feedback not mounted");
  return { api, renderer };
}

function actionReturning(outcome: unknown): MobileWriteAction {
  return { run: () => Promise.resolve(outcome) } as unknown as MobileWriteAction;
}

beforeEach(() => {
  mocks.notify.mockClear();
  mocks.hapticSuccess.mockClear();
  mocks.hapticError.mockClear();
});

describe("useMobileCancelFeedback 触觉", () => {
  it("撤单成功 → Success 一次", async () => {
    const { api } = mountFeedback();
    await act(async () => {
      await api.cancelOrder(actionReturning({ ran: true }));
    });
    expect(mocks.hapticSuccess).toHaveBeenCalledOnce();
    expect(mocks.hapticError).not.toHaveBeenCalled();
  });

  it("全撤成功 / 终止 TWAP 成功 → 各 Success 一次", async () => {
    const { api } = mountFeedback();
    await act(async () => {
      await api.cancelAllOrders(actionReturning({ ran: true }));
      await api.terminateTwap(actionReturning({ ran: true }));
    });
    expect(mocks.hapticSuccess).toHaveBeenCalledTimes(2);
  });

  it("抛错 → Error 一次", async () => {
    const { api } = mountFeedback();
    const failing = {
      run: () => Promise.reject(new Error("boom")),
    } as unknown as MobileWriteAction;
    await act(async () => {
      await api.cancelOrder(failing);
    });
    expect(mocks.hapticError).toHaveBeenCalledOnce();
    expect(mocks.hapticSuccess).not.toHaveBeenCalled();
  });

  it("门挡下（gate）→ Error 一次", async () => {
    const { api } = mountFeedback();
    await act(async () => {
      await api.cancelOrder(
        actionReturning({ ran: false, reason: { kind: "gate", gate: "Resolving" } }),
      );
    });
    expect(mocks.hapticError).toHaveBeenCalledOnce();
  });

  it("NeedsEnableTrading 既不 toast 也不震——反馈是 action 弹的 sheet，而 sheet 开关明确不给触觉", async () => {
    const { api } = mountFeedback();
    await act(async () => {
      await api.cancelOrder(
        actionReturning({ ran: false, reason: { kind: "gate", gate: "NeedsEnableTrading" } }),
      );
    });
    expect(mocks.notify).not.toHaveBeenCalled();
    expect(mocks.hapticError).not.toHaveBeenCalled();
  });

  it("非 gate 的 blocker 既不 toast 也不震（触觉只跟着真出 toast 的分支走）", async () => {
    const { api } = mountFeedback();
    await act(async () => {
      await api.cancelOrder(actionReturning({ ran: false, reason: { kind: "domain" } }));
    });
    expect(mocks.notify).not.toHaveBeenCalled();
    expect(mocks.hapticError).not.toHaveBeenCalled();
    expect(mocks.hapticSuccess).not.toHaveBeenCalled();
  });
});
