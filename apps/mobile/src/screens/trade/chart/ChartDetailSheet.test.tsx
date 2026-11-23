// SIGLA-2082：搜索页持有的币种详情 sheet——✕ 取消本 sheet；Buy / Sell 整栈收起 = 只撤持有屏（关掉离场转场）
// 再落 Trade，sheet 由原生随宿主离场下滑，不能自己先关（先关会露出整段搜索页再硬切）。
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ChartDetailSheet,
  useChartDetailSheet,
  type ChartDetailSheetHandle,
} from "./ChartDetailSheet";
import type { ChartPresentation } from "./ChartPresentation";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  setOptions: vi.fn(),
  blurListener: undefined as (() => void) | undefined,
  addListener: vi.fn(),
  present: vi.fn(),
  cancel: vi.fn(),
  dismissKeyboard: vi.fn(),
  presentation: undefined as ChartPresentation | undefined,
}));

vi.mock("react-native", () => ({ Keyboard: { dismiss: mocks.dismissKeyboard } }));
vi.mock("expo-router", () => ({
  useRouter: () => ({ navigate: mocks.navigate }),
  useNavigation: () => ({ setOptions: mocks.setOptions, addListener: mocks.addListener }),
}));
vi.mock("../../../ui", () => ({
  useSheet: () => ({ present: mocks.present, cancel: mocks.cancel, confirm: vi.fn() }),
  Sheet: ({ children, size }: { children: ReactNode; size: string }) =>
    createElement("Sheet", { size }, children),
}));
vi.mock("./ChartScreen", () => ({
  ChartScreen: ({ presentation }: { presentation: ChartPresentation }) => {
    mocks.presentation = presentation;
    return null;
  },
}));

function mount(host?: "stack" | "tab"): ChartDetailSheetHandle {
  let handle: ChartDetailSheetHandle | undefined;
  function Host() {
    const sheet = useChartDetailSheet();
    handle = sheet;
    return <ChartDetailSheet sheet={sheet} host={host} />;
  }
  const renderer = createRoot();
  act(() => renderer.render(<Host />));
  if (handle === undefined) throw new Error("not mounted");
  return handle;
}

function sheetPresentation() {
  const presentation = mocks.presentation;
  if (presentation?.kind !== "sheet") throw new Error("expected sheet presentation");
  return presentation;
}

describe("ChartDetailSheet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => setTimeout(cb, 0));
    mocks.presentation = undefined;
    mocks.blurListener = undefined;
    mocks.addListener.mockImplementation((_e: string, cb: () => void) => {
      mocks.blurListener = cb;
      return vi.fn();
    });
  });

  it("open 先收键盘再呈现 sheet", () => {
    const handle = mount();
    handle.open();
    expect(mocks.dismissKeyboard).toHaveBeenCalledOnce();
    expect(mocks.present).toHaveBeenCalledOnce();
  });

  it("✕ 取消本 sheet，不导航", () => {
    mount();
    sheetPresentation().onClose();
    expect(mocks.cancel).toHaveBeenCalledOnce();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("Buy / Sell：关掉持有屏的离场转场后落 Trade，不自己先关 sheet", () => {
    mount();
    sheetPresentation().onTrade();
    expect(mocks.setOptions).toHaveBeenCalledWith({ animation: "none" });
    expect(mocks.navigate).toHaveBeenCalledWith("/(tabs)/trade");
    expect(mocks.setOptions.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.navigate.mock.invocationCallOrder[0] ?? 0,
    );
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it("tab 宿主 Buy / Sell：落 Trade，等 blur 后隔两帧才收 sheet，不动持有屏转场", () => {
    mount("tab");
    sheetPresentation().onTrade();
    expect(mocks.navigate).toHaveBeenCalledWith("/(tabs)/trade");
    expect(mocks.cancel).not.toHaveBeenCalled();
    mocks.blurListener?.();
    mocks.blurListener?.();
    vi.runAllTimers();
    expect(mocks.cancel).toHaveBeenCalledOnce();
    expect(mocks.setOptions).not.toHaveBeenCalled();
  });

  it("tab 宿主 blur 不来：超时兜底仍收 sheet", () => {
    mount("tab");
    sheetPresentation().onTrade();
    vi.advanceTimersByTime(799);
    expect(mocks.cancel).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(mocks.cancel).toHaveBeenCalledOnce();
  });
});
