// @vitest-environment jsdom
/**
 * 回归：placeholder tab（rowCount=0）不得触发「Too many re-renders」。
 *
 * bug 史：渲染期 clamp 写成 `activeIndex >= rowCount` 且注释误以为渲染期
 * setState 同值会自动 bailout。实际渲染期（render-phase）setState 不做同值
 * 短路——rowCount=0 时 `0 >= 0` 恒真，每帧都 setActiveIndex(0) → 无限重渲。
 * 切到 Spot/Prediction/HIP-3 占位 tab（rows=[]）即崩。修复改为仅在 activeIndex
 * 严格越界时 clamp，使新值必然不同于旧值，自带同值守卫。
 */
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  isSelectorFavoriteHotkey,
  useSymbolKeyboardNav,
  useSymbolSelectorHotkey,
} from "./useSymbolKeyboardNav";

const noop = vi.fn();

describe("useSymbolKeyboardNav", () => {
  it("rowCount=0 时不无限重渲（placeholder tab 回归）", () => {
    expect(() =>
      renderHook(() =>
        useSymbolKeyboardNav({
          open: true,
          rowCount: 0,
          onMoveTab: noop,
          onSelectIndex: noop,
          onToggleFavoriteIndex: noop,
          onClose: noop,
        }),
      ),
    ).not.toThrow();
  });

  it("rowCount 缩小到 0 时把越界 activeIndex 夹回 0", () => {
    const { result, rerender } = renderHook(
      ({ rowCount }) =>
        useSymbolKeyboardNav({
          open: true,
          rowCount,
          onMoveTab: noop,
          onSelectIndex: noop,
          onToggleFavoriteIndex: noop,
          onClose: noop,
        }),
      { initialProps: { rowCount: 5 } },
    );

    act(() => {
      result.current.setActiveIndex(4);
    });
    expect(result.current.activeIndex).toBe(4);

    // 切到占位 tab：rows 清空，越界高亮须夹回且不崩
    expect(() => rerender({ rowCount: 0 })).not.toThrow();
    expect(result.current.activeIndex).toBe(0);
  });

  it("搜索框聚焦时仍处理左右切 tab、上下移行、Cmd+S、Enter 与 Esc", () => {
    const onMoveTab = vi.fn();
    const onSelectIndex = vi.fn();
    const onToggleFavoriteIndex = vi.fn();
    const onClose = vi.fn();
    const { result } = renderHook(() =>
      useSymbolKeyboardNav({
        open: true,
        rowCount: 3,
        onMoveTab,
        onSelectIndex,
        onToggleFavoriteIndex,
        onClose,
      }),
    );
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();

    act(() =>
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })),
    );
    expect(result.current.activeIndex).toBe(1);

    act(() =>
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true })),
    );
    expect(onToggleFavoriteIndex).toHaveBeenCalledWith(1);

    act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(onSelectIndex).toHaveBeenCalledWith(1);

    act(() =>
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })),
    );
    expect(onMoveTab).toHaveBeenCalledWith(1);
    expect(result.current.activeIndex).toBe(0);

    act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(onClose).toHaveBeenCalledOnce();
    input.remove();
  });

  it("全局搜索态（onMoveTab = null）左右键不拦截，交还给搜索框移动光标", () => {
    const { result } = renderHook(() =>
      useSymbolKeyboardNav({
        open: true,
        rowCount: 3,
        onMoveTab: null,
        onSelectIndex: noop,
        onToggleFavoriteIndex: noop,
        onClose: noop,
      }),
    );
    act(() => result.current.setActiveIndex(2));
    const event = new KeyboardEvent("keydown", {
      key: "ArrowLeft",
      bubbles: true,
      cancelable: true,
    });
    act(() => document.dispatchEvent(event));

    expect(event.defaultPrevented).toBe(false);
    expect(result.current.activeIndex).toBe(2);
  });

  it("行重排（行情 tick）时高亮保持在原 index", () => {
    const { result, rerender } = renderHook(
      ({ rowCount }) =>
        useSymbolKeyboardNav({
          open: true,
          rowCount,
          onMoveTab: noop,
          onSelectIndex: noop,
          onToggleFavoriteIndex: noop,
          onClose: noop,
        }),
      { initialProps: { rowCount: 2 } },
    );

    act(() => result.current.setActiveIndex(1));
    rerender({ rowCount: 2 });

    expect(result.current.activeIndex).toBe(1);
  });
});

describe("selector hotkeys", () => {
  it("⌘K / Ctrl+K（含非拉丁布局的 KeyK）切换选择器，普通 K 不触发", () => {
    const onToggle = vi.fn();
    renderHook(() => useSymbolSelectorHotkey(onToggle));

    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true })));
    act(() =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "л", code: "KeyK", ctrlKey: true }),
      ),
    );
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "k" })));

    expect(onToggle).toHaveBeenCalledTimes(2);
  });

  it("收藏键只认 ⌘S / Ctrl+S，不吃 Alt 组合", () => {
    expect(
      isSelectorFavoriteHotkey(new KeyboardEvent("keydown", { key: "s", ctrlKey: true })),
    ).toBe(true);
    expect(
      isSelectorFavoriteHotkey(
        new KeyboardEvent("keydown", { key: "s", metaKey: true, altKey: true }),
      ),
    ).toBe(false);
  });
});
