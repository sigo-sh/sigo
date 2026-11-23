import { act, useEffect, type ReactElement } from "react";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import {
  TabScrollToTopProvider,
  useRegisterTabScrollToTop,
  useTabScrollToTop,
  type TabName,
} from "./tabScrollToTop";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** 挂一个容器到某槽；`scrollToTop` 由用例传进来做断言。 */
function Container({ tab, onScrollToTop }: { tab: TabName | null; onScrollToTop: () => void }) {
  useRegisterTabScrollToTop(tab, onScrollToTop);
  return null;
}

/** 发信号的那一端：把 dispatch 交出去，用例在 act 里直接调。交接走 effect——渲染期调 prop 回调是副作用。 */
function Bar({ onReady }: { onReady: (dispatch: (tab: TabName) => void) => void }) {
  const dispatch = useTabScrollToTop();
  useEffect(() => onReady(dispatch));
  return null;
}

async function render(tree: ReactElement) {
  const renderer = createRoot();
  await act(async () => renderer.render(tree));
  return renderer;
}

describe("tab 回顶信号（SIGLA-605）", () => {
  it("信号只落到同名槽，别的 tab 的容器不动", async () => {
    const portfolio = vi.fn();
    const prediction = vi.fn();
    let dispatch: (tab: TabName) => void = () => undefined;

    const renderer = await render(
      <TabScrollToTopProvider>
        <Bar onReady={(d) => (dispatch = d)} />
        <Container tab="portfolio" onScrollToTop={portfolio} />
        <Container tab="prediction" onScrollToTop={prediction} />
      </TabScrollToTopProvider>,
    );

    await act(async () => dispatch("portfolio"));
    expect(portfolio).toHaveBeenCalledTimes(1);
    expect(prediction).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });

  it("同槽多个容器时取最后注册的那个——切子 tab 的新旧件同帧交替也不会打错", async () => {
    const before = vi.fn();
    const after = vi.fn();
    let dispatch: (tab: TabName) => void = () => undefined;

    const renderer = await render(
      <TabScrollToTopProvider>
        <Bar onReady={(d) => (dispatch = d)} />
        <Container tab="prediction" onScrollToTop={before} />
        <Container tab="prediction" onScrollToTop={after} />
      </TabScrollToTopProvider>,
    );

    await act(async () => dispatch("prediction"));
    expect(after).toHaveBeenCalledTimes(1);
    expect(before).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });

  it("容器卸载后该槽回到无人认领，信号不再打到已卸载的件上", async () => {
    const scrollToTop = vi.fn();
    let dispatch: (tab: TabName) => void = () => undefined;

    const renderer = await render(
      <TabScrollToTopProvider>
        <Bar onReady={(d) => (dispatch = d)} />
        <Container tab="portfolio" onScrollToTop={scrollToTop} />
      </TabScrollToTopProvider>,
    );

    await act(async () =>
      renderer.render(
        <TabScrollToTopProvider>
          <Bar onReady={(d) => (dispatch = d)} />
        </TabScrollToTopProvider>,
      ),
    );
    await act(async () => dispatch("portfolio"));
    expect(scrollToTop).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });

  it("tab 为 null 的容器不认领槽——横滑三页同时在场，只有选中页接信号，切页即换人", async () => {
    const all = vi.fn();
    const crypto = vi.fn();
    let dispatch: (tab: TabName) => void = () => undefined;
    const pages = (selected: "all" | "crypto") => (
      <TabScrollToTopProvider>
        <Bar onReady={(d) => (dispatch = d)} />
        <Container tab={selected === "all" ? "portfolio" : null} onScrollToTop={all} />
        <Container tab={selected === "crypto" ? "portfolio" : null} onScrollToTop={crypto} />
      </TabScrollToTopProvider>
    );

    const renderer = await render(pages("all"));
    await act(async () => dispatch("portfolio"));
    expect(all).toHaveBeenCalledTimes(1);
    expect(crypto).not.toHaveBeenCalled();

    // 往后翻页：前一页先注销后一页再注册，或反过来，槽里留下的都得是新选中页。
    await act(async () => renderer.render(pages("crypto")));
    await act(async () => dispatch("portfolio"));
    expect(crypto).toHaveBeenCalledTimes(1);
    expect(all).toHaveBeenCalledTimes(1);

    await act(async () => renderer.unmount());
  });

  it("Provider 不在场时整体 no-op——屏可以脱离 tab 树单独渲染", async () => {
    const scrollToTop = vi.fn();
    let dispatch: (tab: TabName) => void = () => undefined;

    const renderer = await render(
      <>
        <Bar onReady={(d) => (dispatch = d)} />
        <Container tab="trade" onScrollToTop={scrollToTop} />
      </>,
    );

    await act(async () => dispatch("trade"));
    expect(scrollToTop).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });
});
