/**
 * gammaClient —— 盯**边缘缓存指令真的到达 `fetch`**（ADR-0084 D5 L1）。
 *
 * 为什么值得一条单测：这正是本仓「写了但没生效」那类 bug 的形态——`cf` 是 ky 不认识的字段，
 * 挂错层（挂进 `searchParams`/被 ky 当未知选项吞掉/被 Request 构造丢掉）在类型与运行时都毫无症状，
 * 只有生产上一句「`cf-cache-status` 从来没出现过」能发现。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { gammaClient } from "./gammaClient";

interface CfInit {
  readonly cf?: {
    readonly cacheEverything?: boolean;
    readonly cacheTtlByStatus?: Readonly<Record<string, number>>;
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("gammaClient", () => {
  it("每发请求都带 `cf.cacheEverything`（JSON 不在 CF 默认可缓存扩展名内，不显式开就是不缓存）", async () => {
    const spy = vi.fn(() =>
      Promise.resolve(new Response("[]", { headers: { "content-type": "application/json" } })),
    );
    vi.stubGlobal("fetch", spy);

    await gammaClient.get("events", { searchParams: new URLSearchParams({ limit: "1" }) }).json();

    expect(spy).toHaveBeenCalledOnce();
    const [input, init] = spy.mock.calls[0] as unknown as [Request, CfInit];
    expect(new URL(input.url).pathname).toBe("/events");
    expect(init.cf?.cacheEverything).toBe(true);
    // 🔴 错误响应必须是 0：L0 让全世界同一格内共用一个 URL ⇒ 被钉住的那一发 502 会扇给所有人。
    expect(init.cf?.cacheTtlByStatus).toEqual({ "200-299": 60, "400-499": 0, "500-599": 0 });
  });
});
