import { describe, expect, it, vi } from "vitest";

import { createInputDemand } from "./createInputDemand";

function source() {
  const release = vi.fn();
  const unwatch = vi.fn();
  const retain = vi.fn(() => release);
  const watch = vi.fn((_listener: () => void) => unwatch);
  return { retain, watch, release, unwatch };
}

async function flushMicrotasks() {
  await Promise.resolve();
}

describe("createInputDemand", () => {
  it("sheet 遮挡（只要数据不要展示）保留订阅，只停监听", async () => {
    const s = source();
    const listener = vi.fn();
    const demand = createInputDemand({ retain: s.retain, watch: s.watch }, listener);

    demand.apply({ display: true, data: true });
    expect(s.retain).toHaveBeenCalledOnce();
    expect(s.watch).toHaveBeenCalledWith(listener);

    demand.apply({ display: false, data: true });
    await flushMicrotasks();
    expect(s.unwatch).toHaveBeenCalledOnce();
    expect(s.release).not.toHaveBeenCalled();

    demand.apply({ display: true, data: true });
    expect(s.retain).toHaveBeenCalledOnce();
    expect(s.watch).toHaveBeenCalledTimes(2);
  });

  it("失焦（两样都不要）才释放订阅，且释放推迟到本任务末让同键新持有者先接管", async () => {
    const s = source();
    const demand = createInputDemand({ retain: s.retain, watch: s.watch }, vi.fn());
    demand.apply({ display: true, data: true });

    demand.apply({ display: false, data: false });
    expect(s.release).not.toHaveBeenCalled();
    await flushMicrotasks();
    expect(s.release).toHaveBeenCalledOnce();
    expect(s.unwatch).toHaveBeenCalledOnce();
  });

  it("重复 apply 同一需求不重复接线", () => {
    const s = source();
    const demand = createInputDemand({ retain: s.retain, watch: s.watch }, vi.fn());
    demand.apply({ display: true, data: true });
    demand.apply({ display: true, data: true });
    expect(s.retain).toHaveBeenCalledOnce();
    expect(s.watch).toHaveBeenCalledOnce();
  });

  it("stop 释放全部并可再次 apply", async () => {
    const s = source();
    const demand = createInputDemand({ retain: s.retain, watch: s.watch }, vi.fn());
    demand.apply({ display: true, data: true });
    demand.stop();
    await flushMicrotasks();
    expect(s.release).toHaveBeenCalledOnce();
    expect(s.unwatch).toHaveBeenCalledOnce();

    demand.apply({ display: false, data: true });
    expect(s.retain).toHaveBeenCalledTimes(2);
    expect(s.watch).toHaveBeenCalledOnce();
  });

  it("没有输入源时是空操作", () => {
    const demand = createInputDemand({}, vi.fn());
    expect(() => {
      demand.apply({ display: true, data: true });
      demand.stop();
    }).not.toThrow();
  });
});
