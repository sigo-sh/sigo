import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getActiveOutcomeCoin,
  selectOutcomeCoin,
  subscribeActiveOutcomeCoin,
} from "../outcomeActiveStore";

// store 是模块级单例，每次测试前重置到初始状态
beforeEach(() => {
  selectOutcomeCoin(null);
});

describe("outcome active store", () => {
  it("初始状态 useActiveOutcomeCoin 返回 null", () => {
    expect(getActiveOutcomeCoin()).toBeNull();
  });

  it("selectOutcomeCoin(slug) 后 useActiveOutcomeCoin 返回该 slug", () => {
    selectOutcomeCoin("world-cup-saudi-arabia-vs-uruguay-saudi-arabia-yes");
    expect(getActiveOutcomeCoin()).toBe("world-cup-saudi-arabia-vs-uruguay-saudi-arabia-yes");
  });

  it("subscribeActiveOutcomeCoin 在 coin 变化时触发回调", () => {
    const cb = vi.fn();
    const unsub = subscribeActiveOutcomeCoin(cb);

    selectOutcomeCoin("world-cup-saudi-arabia-vs-uruguay-saudi-arabia-yes");
    expect(cb).toHaveBeenCalledWith({
      slug: "world-cup-saudi-arabia-vs-uruguay-saudi-arabia-yes",
      intent: "push",
    });

    unsub();
    selectOutcomeCoin("may-cpi-year-over-year-below-43-yes");
    expect(cb).toHaveBeenCalledTimes(1); // unsub 后不再触发
  });

  it("selectOutcomeCoin(slug, { replace: true }) 传递 replace intent", () => {
    const cb = vi.fn();
    const unsub = subscribeActiveOutcomeCoin(cb);

    selectOutcomeCoin("world-cup-saudi-arabia-vs-uruguay-saudi-arabia-yes", {
      replace: true,
    });
    expect(cb).toHaveBeenCalledWith({
      slug: "world-cup-saudi-arabia-vs-uruguay-saudi-arabia-yes",
      intent: "replace",
    });

    unsub();
  });
});
