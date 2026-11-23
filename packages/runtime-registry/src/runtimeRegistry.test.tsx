import { use } from "react";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  bindRuntime,
  bindRuntimes,
  createRuntimeSlot,
  RuntimeRegistryProvider,
  useRuntime,
  type RuntimeBinding,
} from "./index";
import { RuntimeRegistryContext } from "./runtimeRegistryContext";
import { EMPTY_RUNTIME_REGISTRY, extendRuntimeRegistry } from "./runtimeSlot";

interface FakeRuntime {
  readonly id: string;
}

const alphaSlot = createRuntimeSlot<FakeRuntime>("alpha");
const betaSlot = createRuntimeSlot<FakeRuntime>("beta");

function wrapperFor(create: () => readonly RuntimeBinding[]) {
  return function Wrapper({ children }: { readonly children: React.ReactNode }) {
    return <RuntimeRegistryProvider create={create}>{children}</RuntimeRegistryProvider>;
  };
}

describe("runtime registry", () => {
  it("一层 Provider 同时喂多个 slot", () => {
    const alpha: FakeRuntime = { id: "alpha" };
    const beta: FakeRuntime = { id: "beta" };
    const wrapper = wrapperFor(() => [bindRuntime(alphaSlot, alpha), bindRuntime(betaSlot, beta)]);

    const { result } = renderHook(() => [useRuntime(alphaSlot), useRuntime(betaSlot)] as const, {
      wrapper,
    });

    expect(result.current[0]).toBe(alpha);
    expect(result.current[1]).toBe(beta);
  });

  it("嵌套 Provider 与父层合并，同 slot 由内层覆盖", () => {
    const outerAlpha: FakeRuntime = { id: "outer-alpha" };
    const outerBeta: FakeRuntime = { id: "outer-beta" };
    const innerBeta: FakeRuntime = { id: "inner-beta" };
    const Outer = wrapperFor(() => [
      bindRuntime(alphaSlot, outerAlpha),
      bindRuntime(betaSlot, outerBeta),
    ]);
    const Inner = wrapperFor(() => [bindRuntime(betaSlot, innerBeta)]);

    const { result } = renderHook(() => [useRuntime(alphaSlot), useRuntime(betaSlot)] as const, {
      wrapper: ({ children }) => (
        <Outer>
          <Inner>{children}</Inner>
        </Outer>
      ),
    });

    expect(result.current[0]).toBe(outerAlpha);
    expect(result.current[1]).toBe(innerBeta);
  });

  it("未注入的 slot 抛错并点名 label", () => {
    const wrapper = wrapperFor(() => [bindRuntime(alphaSlot, { id: "alpha" })]);
    // React 会把渲染期异常打到 console.error，本用例的红字是预期产物。
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(() => renderHook(() => useRuntime(betaSlot), { wrapper })).toThrow(/beta/);
  });

  it("create 只跑一次——重渲不重建 runtime", () => {
    const create = vi.fn(() => [bindRuntime(alphaSlot, { id: "alpha" })]);
    const wrapper = wrapperFor(create);

    const { rerender, result } = renderHook(() => useRuntime(alphaSlot), { wrapper });
    const first = result.current;
    rerender();

    expect(create).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(first);
  });

  it("重渲时 context value 引用不变——不靠 React Compiler 兜", () => {
    const wrapper = wrapperFor(() => [bindRuntime(alphaSlot, { id: "alpha" })]);

    const { rerender, result } = renderHook(() => use(RuntimeRegistryContext), { wrapper });
    const first = result.current;
    rerender();

    expect(result.current).toBe(first);
  });

  it("模块重新求值出的新 slot 对象仍读得到——键是 label，不是对象引用", () => {
    const alpha: FakeRuntime = { id: "alpha" };
    const wrapper = wrapperFor(() => [bindRuntime(alphaSlot, alpha)]);
    // Fast Refresh 重跑 `xxxRuntimeSlot.ts` 就是这个效果：同 label、新对象。
    const reevaluatedAlphaSlot = createRuntimeSlot<FakeRuntime>("alpha");

    const { result } = renderHook(() => useRuntime(reevaluatedAlphaSlot), { wrapper });

    expect(result.current).toBe(alpha);
  });

  it("同一批绑定里 label 撞名直接抛——后者会静默顶掉前者", () => {
    const duplicate = createRuntimeSlot<FakeRuntime>("alpha");

    expect(() =>
      extendRuntimeRegistry(EMPTY_RUNTIME_REGISTRY, [
        bindRuntime(alphaSlot, { id: "first" }),
        bindRuntime(duplicate, { id: "second" }),
      ]),
    ).toThrow(/label 撞名："alpha"/);
  });

  it("bindRuntimes 抓 deps 键与 slot 错配——tsc 看不见这种结构兼容的写反", () => {
    const deps = { alpha: { id: "a" } };

    expect(() =>
      // alpha 那一格绑到了 beta 的 slot：两个 deps 结构同形，tsc 全无反应。
      bindRuntimes(deps, { alpha: (d) => bindRuntime(betaSlot, { id: d.id }) }),
    ).toThrow(/deps 键 "alpha" 绑到了 slot "beta"/);
  });

  it("bindRuntimes 按 deps 的每个键各产一条 binding", () => {
    interface Deps {
      readonly alpha: { readonly id: string };
      readonly beta: { readonly id: string };
    }
    const deps: Deps = { alpha: { id: "a" }, beta: { id: "b" } };

    const bindings = bindRuntimes(deps, {
      alpha: (d) => bindRuntime(alphaSlot, { id: `alpha-${d.id}` }),
      beta: (d) => bindRuntime(betaSlot, { id: `beta-${d.id}` }),
    });

    const { result } = renderHook(() => [useRuntime(alphaSlot), useRuntime(betaSlot)] as const, {
      wrapper: wrapperFor(() => bindings),
    });

    expect(result.current[0]).toEqual({ id: "alpha-a" });
    expect(result.current[1]).toEqual({ id: "beta-b" });
  });
});
