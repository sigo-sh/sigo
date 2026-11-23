// 仓位 TP/SL 反馈的触觉接线（SIGLA-641）。只钉「哪个 outcome 震哪一档」。
import { act } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  notify: vi.fn(),
  hapticSuccess: vi.fn(),
  hapticError: vi.fn(),
  hapticImpact: vi.fn(),
}));

vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    i18n: { _: (descriptor: { message?: string }) => descriptor.message ?? "" },
  }),
}));
vi.mock("../../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../../../platform/haptics/haptics", () => ({
  hapticSuccess: mocks.hapticSuccess,
  hapticError: mocks.hapticError,
  hapticImpact: mocks.hapticImpact,
}));

const { useMobilePositionTpslFeedback } = await import("./useMobilePositionTpslFeedback");

function mountFeedback() {
  let api: ReturnType<typeof useMobilePositionTpslFeedback> | undefined;
  function Probe() {
    api = useMobilePositionTpslFeedback();
    return null;
  }
  const renderer = createRoot();
  act(() => renderer.render(<Probe />));
  if (api === undefined) throw new Error("feedback not mounted");
  return api;
}

beforeEach(() => {
  mocks.notify.mockClear();
  mocks.hapticSuccess.mockClear();
  mocks.hapticError.mockClear();
  mocks.hapticImpact.mockClear();
});

describe("useMobilePositionTpslFeedback 触觉", () => {
  it("提交成功 → Success 一次", () => {
    const api = mountFeedback();
    act(() => {
      api.resolve({ kind: "ok", canceledExisting: false });
    });
    expect(mocks.hapticSuccess).toHaveBeenCalledOnce();
    expect(mocks.hapticError).not.toHaveBeenCalled();
  });

  it("被门挡下（blocked）→ Error 一次", () => {
    const api = mountFeedback();
    act(() => {
      api.resolve({ kind: "blocked", blocker: "missingLeg" });
    });
    expect(mocks.hapticError).toHaveBeenCalledOnce();
    expect(mocks.hapticSuccess).not.toHaveBeenCalled();
  });

  it("被拒（rejected）→ Error 一次", () => {
    const api = mountFeedback();
    act(() => {
      api.resolve({ kind: "rejected", detail: "boom", canceledExisting: false });
    });
    expect(mocks.hapticError).toHaveBeenCalledOnce();
  });

  it("结果不明（unknown）→ warning 引导核实挂单，Impact 一次、不报成功", () => {
    const api = mountFeedback();
    let settled: boolean | undefined;
    act(() => {
      settled = api.resolve({ kind: "unknown", canceledExisting: true });
    });
    expect(settled).toBe(false);
    expect(mocks.notify).toHaveBeenCalledWith(
      expect.stringContaining("couldn't be confirmed"),
      "warning",
    );
    expect(mocks.hapticImpact).toHaveBeenCalledOnce();
    expect(mocks.hapticSuccess).not.toHaveBeenCalled();
  });

  it("提交没跑起来（reject）→ Error 一次", () => {
    const api = mountFeedback();
    act(() => api.reject());
    expect(mocks.hapticError).toHaveBeenCalledOnce();
  });
});
