// 三层 ErrorBoundary 共用底座的核心机制（SIGLA-713）：渲染期异常不炸兄弟子树、回退 UI 接管、
// retry 重挂子树、onError 调用一次。三层各自的落点测试见 ScreenErrorBoundary.test.tsx /
// SheetErrorBoundary.test.tsx / RootErrorFallback.test.tsx。
import { act, createElement, useState } from "react";
import { createRoot } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppErrorBoundary, type ErrorFallbackProps } from "./AppErrorBoundary";

// 默认上报口会经 observability 拖进真 Sentry RN SDK（顶层要 RN 运行时）；本文件只测 boundary 机制，上报换空。
vi.mock("../observability/sentry", () => ({ reportMobileBoundaryError: vi.fn() }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function Fallback({ error, retry }: ErrorFallbackProps) {
  return createElement("Fallback", { message: error.message, retry });
}

function Sibling() {
  return createElement("Sibling");
}

/** 挂载后按 `shouldThrow` 决定是否抛——retry 用例靠外部翻转它来模拟「问题已解决」。 */
function Bomb({ shouldThrow }: { readonly shouldThrow: boolean }) {
  if (shouldThrow) throw new Error("boom");
  return createElement("Recovered");
}

describe("AppErrorBoundary", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    // React 对被边界接住的异常仍会打一条 dev 日志（与 componentDidCatch 是两回事），压掉测试噪音。
    consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => consoleError.mockRestore());

  it("子树抛错：兄弟子树仍在，回退 UI 渲染，onError 调用一次", async () => {
    const onError = vi.fn();
    const renderer = createRoot();

    await act(async () =>
      renderer.render(
        createElement(
          "Root",
          null,
          <AppErrorBoundary scope="test" Fallback={Fallback} onError={onError}>
            <Bomb shouldThrow />
          </AppErrorBoundary>,
          createElement(Sibling),
        ),
      ),
    );

    expect(renderer.container.queryAll((n) => n.type === "Sibling")).toHaveLength(1);
    const fallback = renderer.container.queryAll((n) => n.type === "Fallback");
    expect(fallback).toHaveLength(1);
    expect((fallback[0]!.props as { message: string }).message).toBe("boom");
    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0]![0]).toBeInstanceOf(Error);

    await act(async () => renderer.unmount());
  });

  it("retry 清空 error state，子树按当前 props 全新挂载（问题解决后可恢复）", async () => {
    const onError = vi.fn();
    const renderer = createRoot();

    function Harness() {
      const [shouldThrow, setShouldThrow] = useState(true);
      return createElement(
        "Root",
        null,
        <AppErrorBoundary scope="test" Fallback={Fallback} onError={onError}>
          <Bomb shouldThrow={shouldThrow} />
        </AppErrorBoundary>,
        createElement("FixIt", { onPress: () => setShouldThrow(false) }),
      );
    }

    await act(async () => renderer.render(createElement(Harness)));
    expect(renderer.container.queryAll((n) => n.type === "Fallback")).toHaveLength(1);

    // 先修好问题（下一次挂载不再抛），再点 retry——顺序对应真实用户操作不可能预知未来。
    const fixIt = renderer.container.queryAll((n) => n.type === "FixIt")[0]!;
    await act(async () => (fixIt.props as { onPress: () => void }).onPress());

    const retry = (
      renderer.container.queryAll((n) => n.type === "Fallback")[0]!.props as {
        retry: () => void;
      }
    ).retry;
    await act(async () => retry());

    expect(renderer.container.queryAll((n) => n.type === "Fallback")).toHaveLength(0);
    expect(renderer.container.queryAll((n) => n.type === "Recovered")).toHaveLength(1);
    expect(onError).toHaveBeenCalledOnce();

    await act(async () => renderer.unmount());
  });
});
