// 原生 sheet 的 scrollable 登记簿（SIGLA-1910）：横滑 pager 每页一条列表，只有当前页交接下拉关闭。
import { describe, expect, it, vi } from "vitest";

import { SheetScrollableClaims } from "./sheetScope";

describe("SheetScrollableClaims", () => {
  it("后登记者生效；撤销后回落到仍在场的上一位，全撤销后为空", () => {
    const claims = new SheetScrollableClaims();
    const pageA = {};
    const pageB = {};
    const releaseA = claims.claim(pageA);
    expect(claims.getRef().current).toBe(pageA);
    const releaseB = claims.claim(pageB);
    expect(claims.getRef().current).toBe(pageB);
    releaseB();
    expect(claims.getRef().current).toBe(pageA);
    releaseA();
    expect(claims.getRef().current).toBeNull();
  });

  it("生效者每变一次换新的 ref 对象（TrueSheet 是 PureComponent，只认 props 引用变化）；不变则不通知", () => {
    const claims = new SheetScrollableClaims();
    const listener = vi.fn();
    claims.subscribe(listener);
    const pageA = {};
    const pageB = {};
    const empty = claims.getRef();
    const releaseA = claims.claim(pageA);
    const refA = claims.getRef();
    expect(refA).not.toBe(empty);
    // 切页：先撤旧页、再登记新页
    releaseA();
    claims.claim(pageB);
    expect(claims.getRef()).not.toBe(refA);
    expect(claims.getRef().current).toBe(pageB);
    // 非生效者撤销不改生效者：引用不变、不通知
    const releaseHidden = claims.claim(pageA);
    listener.mockClear();
    const releaseTop = claims.claim(pageB);
    const refTop = claims.getRef();
    releaseHidden();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(claims.getRef()).toBe(refTop);
    releaseTop();
  });
});
