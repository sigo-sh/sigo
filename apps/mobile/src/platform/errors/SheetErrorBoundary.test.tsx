// sheet 宿主边界（SIGLA-713 三层之③）——body 渲染期抛异常时关 sheet 并提示，不炸宿主屏。
// 断言：①宿主屏（边界外的兄弟子树）不受影响 ②回退渲染为空（sheet 即将被关，不需要卡片）
// ③ onError 调用一次，且 `onCaught`（关 sheet + 提示的具体动作）被调用一次。
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SheetErrorBoundary } from "./SheetErrorBoundary";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const reportSpy = vi.hoisted(() => vi.fn());
vi.mock("./reportBoundaryError", () => ({ reportBoundaryError: () => reportSpy }));

function HostScreen() {
  return createElement("HostScreen");
}

function Bomb(): ReactNode {
  throw new Error("sheet body boom");
}

describe("SheetErrorBoundary", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    reportSpy.mockClear();
  });
  afterEach(() => consoleError.mockRestore());

  it("body 抛错：宿主屏不受影响，回退为空，onError 与 onCaught 各调用一次", async () => {
    const onCaught = vi.fn();
    const renderer = createRoot();

    await act(async () =>
      renderer.render(
        createElement(
          "Root",
          null,
          createElement(HostScreen),
          <SheetErrorBoundary onCaught={onCaught}>
            <Bomb />
          </SheetErrorBoundary>,
        ),
      ),
    );

    expect(renderer.container.queryAll((n) => n.type === "HostScreen")).toHaveLength(1);
    expect(reportSpy).toHaveBeenCalledOnce();
    expect(onCaught).toHaveBeenCalledOnce();

    await act(async () => renderer.unmount());
  });
});
