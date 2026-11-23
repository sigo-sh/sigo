// 历史表读契约（SIGLA-519）的判别规则。核心反证：**零行不足以推出「空历史」**——
// 只有 `hasSnapshot` 为真（对应 query 成功返回过）时零行才是真实空态，否则是 loading 或 error。
import { describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { resolveAccountHistoryRead } from "./accountHistoryRead";

const USER = "0xabc" as Address;
const RECOVERY = { retry: vi.fn(), isRetrying: false };

function resolve(input: {
  identity?: Address | undefined;
  rows?: ReadonlyArray<string>;
  hasSnapshot?: boolean;
  isError?: boolean;
  joinIsReady?: boolean;
  joinIsError?: boolean;
}) {
  return resolveAccountHistoryRead({
    identity: "identity" in input ? input.identity : USER,
    rows: input.rows ?? [],
    hasSnapshot: input.hasSnapshot ?? false,
    isError: input.isError ?? false,
    // 默认联表输入已就绪，这样每条用例只谈它自己要谈的那个变量。
    join: { isReady: input.joinIsReady ?? true, isError: input.joinIsError ?? false },
    recovery: RECOVERY,
  });
}

describe("resolveAccountHistoryRead", () => {
  it("无 read identity 时 unavailable，且不给 Retry", () => {
    const read = resolve({ identity: undefined, isError: true });
    expect(read).toEqual({ kind: "unavailable" });
  });

  it("首次无缓存加载中是 loading，不是空历史", () => {
    expect(resolve({ hasSnapshot: false }).kind).toBe("loading");
  });

  it("无缓存终态失败是 error + Retry，永不冒充 empty", () => {
    const read = resolve({ hasSnapshot: false, isError: true });
    expect(read.kind).toBe("error");
    expect(read).toMatchObject({ retry: RECOVERY.retry, isRetrying: false });
  });

  it("query 成功返回零行才是真实空态（ready + 零行）", () => {
    const read = resolve({ hasSnapshot: true, rows: [] });
    expect(read).toEqual({ kind: "ready", rows: [] });
  });

  it("成功返回有行时是 ready 且原样带行", () => {
    expect(resolve({ hasSnapshot: true, rows: ["a", "b"] })).toEqual({
      kind: "ready",
      rows: ["a", "b"],
    });
  });

  it("有缓存后刷新失败保留整批旧行并转 degraded + Retry", () => {
    const read = resolve({ hasSnapshot: true, rows: ["a"], isError: true });
    expect(read).toMatchObject({ kind: "degraded", rows: ["a"], retry: RECOVERY.retry });
  });

  it("失败优先于 loading：无快照且已终态失败时不转圈", () => {
    // 一条挂住的 query 若让 loading 赢，失败会被永久掩盖成加载中。
    expect(resolve({ hasSnapshot: false, isError: true }).kind).toBe("error");
  });
  // ── 联表输入（perp markets）也算快照的一部分 ───────────────────────────────
  // 历史行按 coin join 市场，join 不上的行被投影整条丢掉。只看表 query 会把
  // 「市场还没到」判成「真实空历史」——正是本票要消灭的那种谎。
  it("表 query 已成功但联表输入未就绪时仍是 loading，不是空历史", () => {
    expect(resolve({ hasSnapshot: true, rows: [], joinIsReady: false }).kind).toBe("loading");
  });

  it("联表输入读失败且无可展示快照时是 error + Retry，而不是永久空态", () => {
    const read = resolve({ hasSnapshot: true, rows: [], joinIsReady: false, joinIsError: true });
    expect(read.kind).toBe("error");
    expect(read).toMatchObject({ retry: RECOVERY.retry });
  });

  it("联表输入有旧快照但刷新失败时保留行并转 degraded", () => {
    const read = resolve({ hasSnapshot: true, rows: ["a"], joinIsError: true });
    expect(read).toMatchObject({ kind: "degraded", rows: ["a"] });
  });
});
