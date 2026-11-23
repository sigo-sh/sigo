// @vitest-environment jsdom
// 规则编辑器 hook（SIG-210 / SIG-212）：包住 reducer 与保存。真 hook 跑在 `/testing` 的假 runtime 上，只摆保存版本端点。
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { TEMPLATE_DEFINITIONS } from "../../application/views/rule-editor/__fixtures__/ruleDefinitions";
import { ruleEditorReducer } from "../../application/views/rule-editor/reducer";
import type { StrategyVersion } from "../../domain/entities/strategy";
import type { StructuredStrategyDefinition } from "../../domain/structured/definition";
import type { StrategyApi } from "../../infrastructure/client/strategyApi";
import { StrategyApiError } from "../../infrastructure/client/strategyApiError";
import {
  createTestStrategyOwnerSession,
  createTestStrategyRuntime,
} from "../../testing/createTestStrategyRuntime";
import { StrategyRuntimeProvider } from "../providers/StrategyRuntimeProvider";
import { useRuleEditor } from "./useRuleEditor";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const SESSION = createTestStrategyOwnerSession();
const PLATFORM = createTestPlatformRuntime();
const [, RSI_TEMPLATE] = TEMPLATE_DEFINITIONS[0]!;

const versionOf = (id: string, definition?: StructuredStrategyDefinition) =>
  ({ id, ...(definition === undefined ? {} : { definition }) }) as StrategyVersion;

function mount(api: Partial<StrategyApi>, version: StrategyVersion | undefined) {
  const runtime = createTestStrategyRuntime({ api });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(
      RuntimeRegistryProvider,
      { create: () => [bindRuntime(platformRuntimeSlot, PLATFORM)] },
      createElement(
        StrategyRuntimeProvider,
        { deps: runtime },
        createElement(QueryClientProvider, { client }, children),
      ),
    );
  return renderHook(
    ({ current }: { current: StrategyVersion | undefined }) =>
      useRuleEditor(SESSION, "script-1", current),
    { wrapper, initialProps: { current: version } },
  );
}

describe("useRuleEditor", () => {
  it("纯代码版本 / 还没加载：没有编辑器", () => {
    expect(mount({}, versionOf("v1")).result.current.view).toBeNull();
    expect(mount({}, undefined).result.current.view).toBeNull();
  });

  it("编辑 → 保存成新版本；保存后以新版本为基线（壳还没换到新版本时也不回退）", async () => {
    const saveVersion = vi.fn((_scriptId: string, input: unknown) =>
      Promise.resolve(
        versionOf("v2", (input as { definition: StructuredStrategyDefinition }).definition),
      ),
    );
    const hook = mount({ saveVersion }, versionOf("v1", RSI_TEMPLATE));
    act(() =>
      hook.result.current.dispatch({
        type: "setThreshold",
        ruleId: "buy-dip",
        path: [],
        text: "25",
      }),
    );
    expect(hook.result.current.view?.dirty).toBe(true);

    let outcome: Awaited<ReturnType<typeof hook.result.current.save>> | undefined;
    await act(async () => {
      outcome = await hook.result.current.save();
    });
    expect(outcome).toMatchObject({ ok: true, version: { id: "v2" } });
    const saved = saveVersion.mock.calls[0]!;
    expect(saved[0]).toBe("script-1");
    expect(saved[1]).toMatchObject({
      definition: { parameters: [{ defval: 14 }, { id: "oversold", defval: 25 }, { defval: 50 }] },
    });
    expect(hook.result.current.view?.dirty).toBe(false);
    expect(hook.result.current.view?.parameters[1]?.text).toBe("25");

    hook.rerender({ current: versionOf("v2", saved[1] as never) });
    expect(hook.result.current.view?.parameters[1]?.text).toBe("25");
    hook.rerender({ current: versionOf("v9", RSI_TEMPLATE) });
    expect(hook.result.current.view?.parameters[1]?.text).toBe("30");
  });

  it("请求在路上时又改的不丢：新版本作基线，改动留在草稿里；退回的问题不挂到改过的草稿上", async () => {
    let resolve: (version: StrategyVersion) => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    const saveVersion = vi
      .fn()
      .mockImplementationOnce(() => new Promise<StrategyVersion>((done) => (resolve = done)))
      .mockImplementationOnce(() => new Promise<StrategyVersion>((_, fail) => (reject = fail)));
    const hook = mount({ saveVersion }, versionOf("v1", RSI_TEMPLATE));
    act(() =>
      hook.result.current.dispatch({ type: "setParameter", parameterId: "oversold", text: "25" }),
    );
    let pending: Promise<unknown> = Promise.resolve();
    act(() => {
      pending = hook.result.current.save();
    });
    act(() =>
      hook.result.current.dispatch({ type: "setParameter", parameterId: "exit", text: "60" }),
    );
    await waitFor(() => expect(saveVersion).toHaveBeenCalledTimes(1));
    const savedDefinition = (
      saveVersion.mock.calls[0]![1] as { definition: StructuredStrategyDefinition }
    ).definition;
    await act(async () => {
      resolve(versionOf("v2", savedDefinition));
      await pending;
    });
    expect(hook.result.current.view?.parameters.map(({ text }) => text)).toEqual([
      "14",
      "25",
      "60",
    ]);
    expect(hook.result.current.view?.dirty).toBe(true);

    act(() => {
      pending = hook.result.current.save();
    });
    act(() =>
      hook.result.current.dispatch({ type: "setParameter", parameterId: "exit", text: "65" }),
    );
    await waitFor(() => expect(saveVersion).toHaveBeenCalledTimes(2));
    await act(async () => {
      reject(
        new StrategyApiError({
          code: "INVALID_DEFINITION",
          status: 422,
          definitionIssues: [{ code: "definition_too_large", path: [], message: "Too large" }],
        }),
      );
      await pending;
    });
    expect(hook.result.current.view?.issues).toEqual([]);
    expect(hook.result.current.attempted).toBe(true);
  });

  it("同一事件里 applyDraft 后马上保存：存的是新草稿；请求中再点保存不重复发", async () => {
    let resolve: (version: StrategyVersion) => void = () => undefined;
    const saveVersion = vi.fn(() => new Promise<StrategyVersion>((done) => (resolve = done)));
    const hook = mount({ saveVersion }, versionOf("v1", RSI_TEMPLATE));
    const fork = ruleEditorReducer(hook.result.current.state!, {
      type: "setParameter",
      parameterId: "exit",
      text: "60",
    });
    let first: Promise<unknown> = Promise.resolve();
    let second: Promise<unknown> = Promise.resolve();
    act(() => {
      hook.result.current.dispatch({ type: "applyDraft", draft: fork.draft });
      first = hook.result.current.save();
      second = hook.result.current.save();
    });
    expect(second).toBe(first);
    await waitFor(() => expect(saveVersion).toHaveBeenCalledTimes(1));
    const sent = (
      saveVersion.mock.calls[0] as unknown as [string, { definition: StructuredStrategyDefinition }]
    )[1].definition;
    expect(sent.parameters[2]?.defval).toBe(60);
    await act(async () => {
      resolve(versionOf("v2", sent));
      await first;
    });
    expect(saveVersion).toHaveBeenCalledTimes(1);
  });

  it("请求途中切到别的版本并编辑：保存回来不覆盖那边的编辑", async () => {
    let resolve: (version: StrategyVersion) => void = () => undefined;
    const saveVersion = vi.fn(() => new Promise<StrategyVersion>((done) => (resolve = done)));
    const hook = mount({ saveVersion }, versionOf("v1", RSI_TEMPLATE));
    act(() =>
      hook.result.current.dispatch({ type: "setParameter", parameterId: "oversold", text: "25" }),
    );
    let pending: Promise<unknown> = Promise.resolve();
    act(() => {
      pending = hook.result.current.save();
    });
    await waitFor(() => expect(saveVersion).toHaveBeenCalledTimes(1));
    hook.rerender({ current: versionOf("v9", RSI_TEMPLATE) });
    act(() =>
      hook.result.current.dispatch({ type: "setParameter", parameterId: "exit", text: "70" }),
    );
    await act(async () => {
      resolve(versionOf("v2", RSI_TEMPLATE));
      await pending;
    });
    expect(hook.result.current.view?.parameters.map(({ text }) => text)).toEqual([
      "14",
      "30",
      "70",
    ]);
    expect(hook.result.current.view?.dirty).toBe(true);
  });

  it("本地校验没过：不发请求，给全部问题，进入失败态", async () => {
    const saveVersion = vi.fn();
    const hook = mount({ saveVersion }, versionOf("v1", RSI_TEMPLATE));
    act(() => hook.result.current.dispatch({ type: "addRule", group: "entryExit" }));
    let outcome: Awaited<ReturnType<typeof hook.result.current.save>> | undefined;
    await act(async () => {
      outcome = await hook.result.current.save();
    });
    expect(saveVersion).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({
      ok: false,
      reason: "invalid",
      issues: [{ code: "empty_condition" }, { code: "missing_action" }],
    });
    expect(hook.result.current.attempted).toBe(true);
  });

  it("服务端 422 INVALID_DEFINITION：问题挂回草稿；其他失败给错误码", async () => {
    const issue = {
      code: "invalid_value",
      path: ["observations", 0],
      message: "Use a positive number",
    };
    const saveVersion = vi
      .fn()
      .mockRejectedValueOnce(
        new StrategyApiError({
          code: "INVALID_DEFINITION",
          status: 422,
          definitionIssues: [issue],
        }),
      )
      .mockRejectedValueOnce(new StrategyApiError({ code: "NETWORK_ERROR" }));
    const hook = mount({ saveVersion }, versionOf("v1", RSI_TEMPLATE));
    act(() =>
      hook.result.current.dispatch({ type: "setParameter", parameterId: "exit", text: "55" }),
    );

    let outcome: Awaited<ReturnType<typeof hook.result.current.save>> | undefined;
    await act(async () => {
      outcome = await hook.result.current.save();
    });
    expect(outcome).toMatchObject({
      ok: false,
      reason: "invalid",
      issues: [{ code: "invalid_value", target: { kind: "observation", observationId: "close" } }],
    });
    expect(hook.result.current.view?.issues.map(({ code }) => code)).toEqual(["invalid_value"]);
    expect(hook.result.current.attempted).toBe(true);

    await act(async () => {
      outcome = await hook.result.current.save();
    });
    expect(outcome).toMatchObject({ ok: false, reason: "error", error: { code: "NETWORK_ERROR" } });
  });
});
