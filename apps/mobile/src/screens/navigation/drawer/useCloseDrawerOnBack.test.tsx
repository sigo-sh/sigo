// SIGLA-2357（ADR-0286 §6 第 6 条）：Android 返回键在抽屉开着时只关抽屉；关着时不接，交给导航照常返回。
import { act } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useCloseDrawerOnBack } from "./useCloseDrawerOnBack";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  listeners: [] as (() => boolean | null | undefined)[],
  closeDrawer: vi.fn(),
}));

vi.mock("react-native", () => ({
  BackHandler: {
    addEventListener: (_event: "hardwareBackPress", listener: () => boolean) => {
      mocks.listeners.push(listener);
      return {
        remove: () => {
          mocks.listeners.splice(mocks.listeners.indexOf(listener), 1);
        },
      };
    },
  },
}));
vi.mock("../../../platform/navigation/drawer/drawerController", () => ({
  closeDrawer: mocks.closeDrawer,
}));

function Harness({ open }: { open: boolean }) {
  useCloseDrawerOnBack(open);
  return null;
}

function render(open: boolean) {
  const renderer = createRoot();
  act(() => renderer.render(<Harness open={open} />));
  return renderer;
}

describe("useCloseDrawerOnBack", () => {
  beforeEach(() => {
    mocks.listeners.length = 0;
    mocks.closeDrawer.mockClear();
  });

  it("抽屉关着：不接返回键", () => {
    render(false);
    expect(mocks.listeners).toHaveLength(0);
  });

  it("抽屉开着：返回键只关抽屉，并吃掉这次返回（导航不再后退）", () => {
    render(true);
    expect(mocks.listeners).toHaveLength(1);
    expect(mocks.listeners[0]!()).toBe(true);
    expect(mocks.closeDrawer).toHaveBeenCalledTimes(1);
  });

  it("开 → 关：撤掉监听，之后的返回键交还导航", () => {
    const renderer = render(true);
    act(() => renderer.render(<Harness open={false} />));
    expect(mocks.listeners).toHaveLength(0);
  });
});
