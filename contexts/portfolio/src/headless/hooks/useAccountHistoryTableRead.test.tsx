// @vitest-environment jsdom
// 单表读状态接线（SIGLA-519）。判据四层：
//   ① 状态由注入的 query 状态决定，不由 rows 长度反推；
//   ② Retry 只打中传进来的那一条 refetch，且是单飞（进行中再点不再触发）；
//   ③ error → retry → 成功后回到 ready（真实行或真实空态），再次失败仍可重试；
//   ④ 有缓存时刷新失败保留 rows（degraded），重试期间 rows 不被清空。
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import type { AccountHistoryRead } from "../../application/accountHistoryRead";
import { useAccountHistoryTableRead } from "./useAccountHistoryTableRead";

const USER = "0xabc" as Address;

/** 成功回填后的完整 source（rerender 用；rows 各用例自己覆盖）。 */
const READY = {
  identity: USER,
  rows: [] as ReadonlyArray<string>,
  hasSnapshot: true,
  isError: false,
  joinIsReady: true,
  joinIsError: false,
};

function expectKind<K extends AccountHistoryRead<string>["kind"]>(
  read: AccountHistoryRead<string>,
  kind: K,
): Extract<AccountHistoryRead<string>, { kind: K }> {
  if (read.kind !== kind) throw new Error(`expected ${kind}, got ${read.kind}`);
  return read as Extract<AccountHistoryRead<string>, { kind: K }>;
}

let refetch = vi.fn(async () => undefined as unknown);
let joinRefetch = vi.fn(async () => undefined as unknown);

interface Source {
  identity: Address | undefined;
  rows: ReadonlyArray<string>;
  hasSnapshot: boolean;
  isError: boolean;
  joinIsReady: boolean;
  joinIsError: boolean;
}

function render(initial: Partial<Source> = {}) {
  const source: Source = {
    identity: USER,
    rows: [],
    hasSnapshot: false,
    isError: false,
    // 默认联表输入已就绪，这样每条用例只谈它自己要谈的那个变量。
    joinIsReady: true,
    joinIsError: false,
    ...initial,
  };
  return renderHook(
    ({ joinIsReady, joinIsError, ...props }: Source) =>
      useAccountHistoryTableRead({
        ...props,
        refetch,
        join: { isReady: joinIsReady, isError: joinIsError, refetch: joinRefetch },
      }),
    { initialProps: source },
  );
}

beforeEach(() => {
  refetch = vi.fn(async () => undefined as unknown);
  joinRefetch = vi.fn(async () => undefined as unknown);
});

describe("useAccountHistoryTableRead", () => {
  it("无缓存失败给出 error + 定向 Retry，点一次只重取这张表", async () => {
    const { result, rerender } = render({ isError: true });
    const read = expectKind(result.current, "error");
    expect(read.isRetrying).toBe(false);

    await act(async () => {
      read.retry();
    });
    expect(refetch).toHaveBeenCalledTimes(1);

    // 重试成功：query 回填数据 + 清错
    rerender({ ...READY, rows: ["a"] });
    expect(expectKind(result.current, "ready").rows).toEqual(["a"]);
  });

  it("重试进行中是单飞：标记置位且重复点击不再触发 refetch", async () => {
    let settle = () => {};
    refetch = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          settle = () => {
            resolve(undefined);
          };
        }),
    );
    const { result } = render({ isError: true });

    act(() => {
      expectKind(result.current, "error").retry();
    });
    expect(expectKind(result.current, "error").isRetrying).toBe(true);

    act(() => {
      expectKind(result.current, "error").retry();
      expectKind(result.current, "error").retry();
    });
    expect(refetch).toHaveBeenCalledTimes(1);

    await act(async () => {
      settle();
    });
    // 仍失败时回到可再次 Retry 的状态
    const after = expectKind(result.current, "error");
    expect(after.isRetrying).toBe(false);
    await act(async () => {
      after.retry();
    });
    expect(refetch).toHaveBeenCalledTimes(2);
  });

  it("成功重试后可以回到真实空态（ready + 零行），而不是继续报错", async () => {
    const { result, rerender } = render({ isError: true });
    await act(async () => {
      expectKind(result.current, "error").retry();
    });
    rerender({ ...READY, rows: [] });
    expect(result.current).toEqual({ kind: "ready", rows: [] });
  });

  it("有缓存时刷新失败保留 rows，重试期间也不清空", async () => {
    let settle = () => {};
    refetch = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          settle = () => {
            resolve(undefined);
          };
        }),
    );
    const { result, rerender } = render({ rows: ["a", "b"], hasSnapshot: true, isError: true });
    const degraded = expectKind(result.current, "degraded");
    expect(degraded.rows).toEqual(["a", "b"]);

    act(() => {
      degraded.retry();
    });
    const retrying = expectKind(result.current, "degraded");
    expect(retrying.isRetrying).toBe(true);
    expect(retrying.rows).toEqual(["a", "b"]);

    await act(async () => {
      settle();
    });
    rerender({ ...READY, rows: ["c"] });
    expect(expectKind(result.current, "ready").rows).toEqual(["c"]);
  });

  it("无 read identity 时 unavailable，Retry 不存在也不触发 refetch", () => {
    const { result } = render({ identity: undefined, isError: true });
    expect(result.current).toEqual({ kind: "unavailable" });
    expect(refetch).not.toHaveBeenCalled();
  });
  // ── 联表输入（perp markets）───────────────────────────────────────────────
  it("联表输入未就绪时保持 loading，即使本表 query 已成功返回零行", () => {
    const { result } = render({ hasSnapshot: true, rows: [], joinIsReady: false });
    expect(result.current.kind).toBe("loading");
  });

  it("联表输入失败时 Retry 只重取联表来源，不抖好端端的本表 query", async () => {
    const { result, rerender } = render({
      hasSnapshot: true,
      rows: [],
      joinIsReady: false,
      joinIsError: true,
    });
    const read = expectKind(result.current, "error");
    await act(async () => {
      read.retry();
    });
    expect(joinRefetch).toHaveBeenCalledTimes(1);
    expect(refetch).not.toHaveBeenCalled();

    rerender({ ...READY, rows: ["a"] });
    expect(expectKind(result.current, "ready").rows).toEqual(["a"]);
  });
});
