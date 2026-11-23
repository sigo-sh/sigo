// @vitest-environment jsdom
/**
 * useTradingWriteAction —— hook 版 run() 委托纯核后的确认前 / 确认后结局（SIGLA-1177）。
 *
 * 确认后被拦统一是 superseded（带 gate / action cause），确认前被拦与没开确认窗仍是原臂；
 * 图表快捷下单走这条，确认期间会话离开 Ready ⇒ superseded（SIGLA-901 的 captureReadiness）。
 */
import { createElement, type ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { WriteActionVerdict } from "../../domain/trading-write/tradingWriteAction";
import type { TradingGateKind } from "../../domain/tradingReadiness";
import { TradingWriteIntentAdapterProvider } from "../providers/tradingWriteIntentContext";
import { useTradingWriteAction, type WriteConfirmation } from "./useTradingWriteAction";

interface Live {
  gateKind: TradingGateKind;
  readinessCurrent: boolean;
  verdict: WriteActionVerdict<string, string>;
  confirmation: WriteConfirmation | undefined;
}

function setup(initial: Partial<Live> & { submit?: () => Promise<string> } = {}) {
  const submit = initial.submit ?? vi.fn(async () => "submitted");
  const live: Live = {
    gateKind: "Ready",
    readinessCurrent: true,
    verdict: { canRun: true, run: submit },
    confirmation: undefined,
    ...initial,
  };
  const guard = vi.fn(() => live.gateKind === "Ready");
  const wrapper = ({ children }: { children?: ReactNode }) =>
    createElement(
      TradingWriteIntentAdapterProvider,
      {
        gateKind: live.gateKind,
        guard,
        requestEnableTrading: () => undefined,
        connect: () => undefined,
        captureReadiness: () => ({
          isCurrent: () => live.readinessCurrent,
          release: () => undefined,
        }),
      },
      children,
    );
  const hook = renderHook(
    () =>
      useTradingWriteAction<string, string>({
        verdict: live.verdict,
        isPending: false,
        confirmation: live.confirmation,
      }),
    { wrapper },
  );
  return { hook, live, submit };
}

/** 确认窗开着时（run 挂起在 request）翻转实时状态并重渲染，再放行确认，返回 run 的结局。 */
async function runWithFlipWhileConfirming(
  ctx: ReturnType<typeof setup>,
  flip: () => void,
): Promise<Awaited<ReturnType<typeof ctx.hook.result.current.run>>> {
  let release: (confirmed: boolean) => void = () => undefined;
  ctx.live.confirmation = {
    required: true,
    request: () =>
      new Promise<boolean>((resolve) => {
        release = resolve;
      }),
  };
  ctx.hook.rerender();
  let pending: ReturnType<typeof ctx.hook.result.current.run> | undefined;
  act(() => {
    pending = ctx.hook.result.current.run();
  });
  flip();
  ctx.hook.rerender();
  await act(async () => {
    release(true);
    await pending;
  });
  return (await pending) as Awaited<ReturnType<typeof ctx.hook.result.current.run>>;
}

describe("useTradingWriteAction 确认前后的结局", () => {
  it("确认后裁决翻转 ⇒ superseded 带 action cause，不提交", async () => {
    const ctx = setup();
    const outcome = await runWithFlipWhileConfirming(ctx, () => {
      ctx.live.verdict = { canRun: false, reason: "balanceChanged" };
    });
    expect(outcome).toEqual({
      ran: false,
      reason: { kind: "superseded", cause: { kind: "action", reason: "balanceChanged" } },
    });
    expect(ctx.submit).not.toHaveBeenCalled();
  });

  it("确认期间会话离开 Ready ⇒ superseded（无 cause，不叠门 UI）", async () => {
    const ctx = setup();
    const outcome = await runWithFlipWhileConfirming(ctx, () => {
      ctx.live.readinessCurrent = false;
      ctx.live.gateKind = "NotReady";
    });
    expect(outcome).toEqual({ ran: false, reason: { kind: "superseded" } });
    expect(ctx.submit).not.toHaveBeenCalled();
  });

  it("确认后门真关了但就绪租约仍在 ⇒ superseded 带 gate cause", async () => {
    const ctx = setup();
    const outcome = await runWithFlipWhileConfirming(ctx, () => {
      ctx.live.gateKind = "NeedsEnableTrading";
    });
    expect(outcome).toEqual({
      ran: false,
      reason: { kind: "superseded", cause: { kind: "gate", gate: "NeedsEnableTrading" } },
    });
    expect(ctx.submit).not.toHaveBeenCalled();
  });

  it("确认前裁决不可提交 ⇒ 仍是 action 臂，确认窗没开", async () => {
    const request = vi.fn(async () => true);
    const { hook } = setup({
      verdict: { canRun: false, reason: "sizeBelowMin" },
      confirmation: { required: true, request },
    });
    let outcome: Awaited<ReturnType<typeof hook.result.current.run>> | undefined;
    await act(async () => {
      outcome = await hook.result.current.run();
    });
    expect(outcome).toEqual({ ran: false, reason: { kind: "action", reason: "sizeBelowMin" } });
    expect(request).not.toHaveBeenCalled();
  });

  it("确认前门没开 ⇒ 仍是 gate 臂", async () => {
    const { hook } = setup({ gateKind: "NeedsEnableTrading" });
    let outcome: Awaited<ReturnType<typeof hook.result.current.run>> | undefined;
    await act(async () => {
      outcome = await hook.result.current.run();
    });
    expect(outcome).toEqual({ ran: false, reason: { kind: "gate", gate: "NeedsEnableTrading" } });
  });

  it("不需要确认（confirmBeforeOrder=false）⇒ 直接提交，裁决不可提交仍是原 action 臂", async () => {
    const ok = setup();
    let outcome: Awaited<ReturnType<typeof ok.hook.result.current.run>> | undefined;
    await act(async () => {
      outcome = await ok.hook.result.current.run();
    });
    expect(outcome).toEqual({ ran: true, result: "submitted" });

    const blocked = setup({
      verdict: { canRun: false, reason: "sizeBelowMin" },
      confirmation: { required: false, request: async () => true },
    });
    await act(async () => {
      outcome = await blocked.hook.result.current.run();
    });
    expect(outcome).toEqual({ ran: false, reason: { kind: "action", reason: "sizeBelowMin" } });
  });

  it("确认后一切仍成立 ⇒ 真提交", async () => {
    const { hook, live, submit } = setup();
    live.confirmation = { required: true, request: async () => true };
    hook.rerender();
    let outcome: Awaited<ReturnType<typeof hook.result.current.run>> | undefined;
    await act(async () => {
      outcome = await hook.result.current.run();
    });
    expect(outcome).toEqual({ ran: true, result: "submitted" });
    expect(submit).toHaveBeenCalledOnce();
  });
});
