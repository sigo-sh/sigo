/**
 * `react-native-pager-view` 的测试替身**工厂**：只渲染子节点、透传 props（`onPageSelected` 等由用例直接
 * 调），并把 `setPage` 交给调用方断言。页的挂载窗口与非选中页的 a11y 隐藏仍由真 `SwipePager` 决定。
 *
 * 与 `reanimatedMock` 同一接法：每个测试文件保留自己那句 `vi.mock`，在 factory 内部 `await import`。
 *
 * ```ts
 * vi.mock("react-native-pager-view", async () =>
 *   (await import("../../../__mocks__/pagerViewMock")).createPagerViewMock(mocks.setPage),
 * );
 * ```
 */
import { createElement, useImperativeHandle, type ReactNode, type Ref } from "react";

// 组件放模块顶层、`setPage` 走模块级变量：React Compiler 在测试期也开着，嵌在工厂函数里的组件会被它
// 当成顶层组件编译，闭包捕获的工厂参数被外提成未定义的全局（实测 `ReferenceError`）。
let onSetPage: (page: number) => void = () => undefined;

function PagerViewMock({ children, ref, ...props }: { children: ReactNode; ref: Ref<unknown> }) {
  // `setPageWithoutAnimation` 与 `setPage` 走同一断言口（SIGLA-838 的跳页无动画瞬切分支要调它，
  // 见 `useSwipeTabsPager.ts`），假件不区分有无动画——用例只关心「pager 收到了跳到哪页」。
  useImperativeHandle(ref, () => ({
    setPage: (page: number) => onSetPage(page),
    setPageWithoutAnimation: (page: number) => onSetPage(page),
  }));
  return createElement("PagerView", props, children);
}

export function createPagerViewMock(setPage: (page: number) => void = () => undefined) {
  onSetPage = setPage;
  return { default: PagerViewMock };
}
