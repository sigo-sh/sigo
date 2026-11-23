import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useFundingLeaveGuard } from "./useFundingLeaveGuard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({ usePreventRemove: vi.fn(), setOptions: vi.fn() }));

vi.mock("expo-router/react-navigation", () => ({
  usePreventRemove: mocks.usePreventRemove,
  useNavigation: () => ({ setOptions: mocks.setOptions }),
}));

function Probe({ busy }: { busy: boolean }) {
  useFundingLeaveGuard(busy);
  return null;
}

async function render(busy: boolean) {
  const root = createRoot();
  await act(async () => {
    root.render(createElement(Probe, { busy }));
  });
  return root;
}

beforeEach(() => {
  mocks.usePreventRemove.mockClear();
  mocks.setOptions.mockClear();
});

describe("useFundingLeaveGuard", () => {
  it("忙碌（签名 / 广播中）⇒ 阻止移除本屏：右滑手势、页头返回、Android 返回键一并失效", async () => {
    await render(true);
    expect(mocks.usePreventRemove).toHaveBeenLastCalledWith(true, expect.any(Function));
  });

  it("空闲 ⇒ 放行，返回不弹拦截", async () => {
    await render(false);
    expect(mocks.usePreventRemove).toHaveBeenLastCalledWith(false, expect.any(Function));
  });

  it("忙碌结束后恢复可返回", async () => {
    const root = await render(true);
    await act(async () => {
      root.render(createElement(Probe, { busy: false }));
    });
    expect(mocks.usePreventRemove).toHaveBeenLastCalledWith(false, expect.any(Function));
  });

  // iOS 右滑的手势识别不读 preventNativeDismiss（react-native-screens 只在 pop 后把页面接回来，
  // 视觉上是滑走再弹回），故忙碌期还要直接关掉手势。
  it("忙碌 ⇒ 关掉右滑手势；忙碌结束恢复", async () => {
    const root = await render(true);
    expect(mocks.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: false });

    await act(async () => {
      root.render(createElement(Probe, { busy: false }));
    });
    expect(mocks.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: true });
  });

  it("空闲不碰手势配置（不覆盖同屏其它忙碌面板的禁用）", async () => {
    await render(false);
    expect(mocks.setOptions).not.toHaveBeenCalled();
  });

  it("忙碌中卸载（如 USDT swap 的 deposit 腿提交后切到等到账）⇒ 恢复手势", async () => {
    const root = await render(true);
    await act(async () => root.unmount());
    expect(mocks.setOptions).toHaveBeenLastCalledWith({ gestureEnabled: true });
  });

  it("被拦下的返回静默吞掉，不另弹确认", async () => {
    await render(true);
    const onPrevent = mocks.usePreventRemove.mock.lastCall?.[1] as () => void;
    expect(() => onPrevent()).not.toThrow();
  });
});
