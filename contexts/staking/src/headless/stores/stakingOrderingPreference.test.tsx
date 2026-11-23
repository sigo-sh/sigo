// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { nextStakingSort } from "../../application/stakingSort";
import {
  bindStakingPreferenceStorage,
  useStakingActionSort,
  useStakingRewardSort,
  useStakingValidatorSort,
  type StakingPreferenceStorage,
} from "../../index";
import { STAKING_ORDERING_STORAGE_KEY } from "../../infrastructure/stakingOrderingPreferenceWire";

function memoryStorage(initial?: string): StakingPreferenceStorage & {
  readonly disk: Map<string, string>;
  readonly emit: () => void;
} {
  const disk = new Map<string, string>();
  if (initial !== undefined) disk.set(STAKING_ORDERING_STORAGE_KEY, initial);
  const listeners = new Set<() => void>();
  return {
    disk,
    emit: () => {
      for (const listener of listeners) listener();
    },
    getItem: (key) => disk.get(key) ?? null,
    setItem: (key, value) => void disk.set(key, value),
    subscribe: (_key, onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
}

const brokenStorage: StakingPreferenceStorage = {
  getItem: () => {
    throw new Error("storage unavailable");
  },
  setItem: () => {
    throw new Error("storage unavailable");
  },
};

describe("useStakingValidatorSort / useStakingRewardSort / useStakingActionSort", () => {
  afterEach(() => {
    bindStakingPreferenceStorage(undefined);
  });

  it("无偏好时三张表各自出厂默认", () => {
    bindStakingPreferenceStorage(memoryStorage());

    const validator = renderHook(() => useStakingValidatorSort());
    const reward = renderHook(() => useStakingRewardSort());
    const action = renderHook(() => useStakingActionSort());

    expect(validator.result.current[0]).toEqual({ key: "status", direction: "asc" });
    expect(reward.result.current[0]).toEqual({ key: "time", direction: "desc" });
    expect(action.result.current[0]).toEqual({ key: "time", direction: "desc" });
  });

  it("注入时把本 context 的偏好键交给 storage 预取（键名不出 context）", () => {
    const preloaded: string[][] = [];
    bindStakingPreferenceStorage({
      ...memoryStorage(),
      preload: (keys) => void preloaded.push([...keys]),
    });

    expect(preloaded).toEqual([[STAKING_ORDERING_STORAGE_KEY]]);
  });

  it("换列从升序起、同列升降翻转，每次选择都以版本化 JSON 落盘", () => {
    const storage = memoryStorage();
    bindStakingPreferenceStorage(storage);
    const { result } = renderHook(() => useStakingValidatorSort());

    act(() => result.current[1]((current) => nextStakingSort(current, "stake")));
    expect(result.current[0]).toEqual({ key: "stake", direction: "asc" });

    act(() => result.current[1]((current) => nextStakingSort(current, "stake")));
    expect(result.current[0]).toEqual({ key: "stake", direction: "desc" });
    expect(JSON.parse(storage.disk.get(STAKING_ORDERING_STORAGE_KEY)!)).toMatchObject({
      version: 1,
      validator: { key: "stake", direction: "desc" },
    });
  });

  it("三张表的排序偏好互不干扰（同一个落盘 key 下的三个子键）", () => {
    const storage = memoryStorage();
    bindStakingPreferenceStorage(storage);
    const validator = renderHook(() => useStakingValidatorSort());
    const reward = renderHook(() => useStakingRewardSort());
    const action = renderHook(() => useStakingActionSort());

    act(() => validator.result.current[1]((current) => nextStakingSort(current, "stake")));
    act(() => reward.result.current[1]((current) => nextStakingSort(current, "amount")));
    act(() => action.result.current[1]((current) => nextStakingSort(current, "validator")));

    expect(validator.result.current[0]).toEqual({ key: "stake", direction: "asc" });
    expect(reward.result.current[0]).toEqual({ key: "amount", direction: "asc" });
    expect(action.result.current[0]).toEqual({ key: "validator", direction: "asc" });
  });

  it("重新挂载从注入 storage 恢复上次 ordering", () => {
    bindStakingPreferenceStorage(
      memoryStorage(
        '{"version":1,"validator":{"key":"name","direction":"desc"},"reward":{"key":"source","direction":"asc"},"action":{"key":"action","direction":"asc"}}',
      ),
    );

    expect(renderHook(() => useStakingValidatorSort()).result.current[0]).toEqual({
      key: "name",
      direction: "desc",
    });
    expect(renderHook(() => useStakingRewardSort()).result.current[0]).toEqual({
      key: "source",
      direction: "asc",
    });
    expect(renderHook(() => useStakingActionSort()).result.current[0]).toEqual({
      key: "action",
      direction: "asc",
    });
  });

  it("损坏偏好回退出厂默认", () => {
    bindStakingPreferenceStorage(memoryStorage("{"));

    expect(renderHook(() => useStakingValidatorSort()).result.current[0]).toEqual({
      key: "status",
      direction: "asc",
    });
  });

  it("storage 读写失败时仍保留本次会话内选择且不抛错", () => {
    bindStakingPreferenceStorage(brokenStorage);
    const { result } = renderHook(() => useStakingValidatorSort());

    expect(result.current[0]).toEqual({ key: "status", direction: "asc" });
    act(() => result.current[1]((current) => nextStakingSort(current, "name")));

    expect(result.current[0]).toEqual({ key: "name", direction: "asc" });
  });

  it("未注入 storage 时退化为会话内存态", () => {
    const first = renderHook(() => useStakingValidatorSort());
    act(() => first.result.current[1]((current) => nextStakingSort(current, "commission")));
    first.unmount();

    const second = renderHook(() => useStakingValidatorSort());

    expect(second.result.current[0]).toEqual({ key: "commission", direction: "asc" });
  });

  it("storage 经 subscribe 通知变更后重读（如异步预取落地）", () => {
    const storage = memoryStorage();
    bindStakingPreferenceStorage(storage);
    const { result } = renderHook(() => useStakingValidatorSort());

    act(() => {
      storage.disk.set(
        STAKING_ORDERING_STORAGE_KEY,
        '{"version":1,"validator":{"key":"uptime","direction":"desc"},"reward":{"key":"time","direction":"desc"},"action":{"key":"time","direction":"desc"}}',
      );
      storage.emit();
    });

    expect(result.current[0]).toEqual({ key: "uptime", direction: "desc" });
  });
});
