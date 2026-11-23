// SIGLA-1633 AC4：未保存改动的返回护栏。干净态放行；脏态拦下并交出「放弃 / 继续编辑」；
// 放弃时重放被拦下的那个返回（不是自己造一个 back），继续编辑清掉待定返回。
import { act, createElement, useEffect } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useProfileEditLeaveGuard, type ProfileEditLeaveGuard } from "./useProfileEditLeaveGuard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  usePreventRemove: vi.fn(),
  setOptions: vi.fn(),
  dispatch: vi.fn(),
}));

vi.mock("expo-router/react-navigation", () => ({
  usePreventRemove: mocks.usePreventRemove,
  useNavigation: () => ({ setOptions: mocks.setOptions, dispatch: mocks.dispatch }),
}));

/** 渲染期不写外部变量（react-hooks/globals）：在 effect 里把最新返回值交出去。 */
const captured: { current: ProfileEditLeaveGuard | undefined } = { current: undefined };

function Probe({
  blocked,
  onReady,
}: {
  blocked: boolean;
  onReady: (guard: ProfileEditLeaveGuard) => void;
}) {
  const guard = useProfileEditLeaveGuard(blocked);
  useEffect(() => {
    onReady(guard);
  }, [guard, onReady]);
  return null;
}

function latest(): ProfileEditLeaveGuard {
  const guard = captured.current;
  if (guard === undefined) throw new Error("guard not captured");
  return guard;
}

const capturedOnReady = (guard: ProfileEditLeaveGuard) => {
  captured.current = guard;
};

async function render(blocked: boolean) {
  const root = createRoot();
  await act(async () => root.render(createElement(Probe, { blocked, onReady: capturedOnReady })));
  return root;
}

beforeEach(() => {
  mocks.usePreventRemove.mockReset();
  mocks.setOptions.mockReset();
  mocks.dispatch.mockReset();
});

describe("useProfileEditLeaveGuard（SIGLA-1633）", () => {
  it("干净态不拦返回，也不碰手势配置", async () => {
    await render(false);
    expect(mocks.usePreventRemove).toHaveBeenLastCalledWith(false, expect.any(Function));
    expect(mocks.setOptions).not.toHaveBeenCalled();
    expect(latest().discardPromptVisible).toBe(false);
  });

  it("脏态拦返回并关掉 iOS 右滑手势；改干净后恢复", async () => {
    const root = await render(true);
    expect(mocks.usePreventRemove).toHaveBeenLastCalledWith(true, expect.any(Function));
    expect(mocks.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: false });

    await act(async () =>
      root.render(createElement(Probe, { blocked: false, onReady: capturedOnReady })),
    );
    expect(mocks.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: true });
  });

  it("被拦下 → 出现放弃确认；继续编辑清掉待定返回且不 dispatch", async () => {
    await render(true);
    const onPrevented = mocks.usePreventRemove.mock.lastCall?.[1] as (options: {
      data: { action: unknown };
    }) => void;

    await act(async () => onPrevented({ data: { action: { type: "GO_BACK" } } }));
    expect(latest().discardPromptVisible).toBe(true);

    await act(async () => latest().keepEditing());
    expect(latest().discardPromptVisible).toBe(false);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it("blocked true→false 作废待定返回：false→true 不会复活旧 dialog", async () => {
    const root = await render(true);
    const onPrevented = mocks.usePreventRemove.mock.lastCall?.[1] as (options: {
      data: { action: unknown };
    }) => void;
    await act(async () => onPrevented({ data: { action: { type: "GO_BACK" } } }));
    expect(latest().discardPromptVisible).toBe(true);

    await act(async () =>
      root.render(createElement(Probe, { blocked: false, onReady: capturedOnReady })),
    );
    expect(latest().discardPromptVisible).toBe(false);

    await act(async () =>
      root.render(createElement(Probe, { blocked: true, onReady: capturedOnReady })),
    );
    expect(latest().discardPromptVisible).toBe(false);
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it("放弃改动经 repeat 重放被拦下的返回（先解除拦截再 dispatch，否则会被再拦一次，SIGLA-2479 M2）", async () => {
    await render(true);
    const action = { type: "POP_TO_TOP" };
    const repeat = vi.fn();
    const onPrevented = mocks.usePreventRemove.mock.lastCall?.[1] as (options: {
      data: { action: unknown };
      repeat: () => void;
    }) => void;

    await act(async () => onPrevented({ data: { action }, repeat }));
    await act(async () => latest().discardChanges());
    expect(repeat).toHaveBeenCalledTimes(1);
    // 直接 dispatch 原 action 会在拦截仍生效时再触发 removePrevented，确认层原样弹回
    expect(mocks.dispatch).not.toHaveBeenCalled();
    expect(latest().discardPromptVisible).toBe(false);
  });

  it("没有待定返回时放弃是 no-op（防误触连点）", async () => {
    await render(true);
    await act(async () => latest().discardChanges());
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it("连点放弃只重放一次", async () => {
    await render(true);
    const repeat = vi.fn();
    const onPrevented = mocks.usePreventRemove.mock.lastCall?.[1] as (options: {
      data: { action: unknown };
      repeat: () => void;
    }) => void;
    await act(async () => onPrevented({ data: { action: { type: "GO_BACK" } }, repeat }));
    await act(async () => {
      latest().discardChanges();
      latest().discardChanges();
    });
    expect(repeat).toHaveBeenCalledTimes(1);
  });
});
