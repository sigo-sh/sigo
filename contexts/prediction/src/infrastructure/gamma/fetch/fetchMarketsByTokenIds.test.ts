/**
 * fetchMarketsByTokenIds —— 按 token 反查市场富化：分块请求 + 按 conditionId 归并 + 单块失败降级。
 *
 * stub 全局 fetch（ky 底层），黑盒断言请求次数（分块）、归并结果、以及**一块失败不拖垮其余**。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchMarketsByTokenIds } from "./fetchMarketsByTokenIds";

const market = (conditionId: string, question: string, tokenId: string) => ({
  conditionId,
  question,
  image: `https://img/${conditionId}.png`,
  clobTokenIds: `["${tokenId}"]`,
  events: [{ title: `Event ${conditionId}` }],
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** stub fetch：按调用序返回 body（模拟每块的响应）；`null` = 该块抛（模拟失败）。 */
function stubResponses(bodies: (unknown[] | null)[]): { calls: number } {
  const state = { calls: 0 };
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      const body = bodies[state.calls++];
      if (body === null) return Promise.reject(new Error("gamma 500"));
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  return state;
}

describe("fetchMarketsByTokenIds", () => {
  it("空输入 → 空 Map，不发请求", async () => {
    const state = stubResponses([]);
    const map = await fetchMarketsByTokenIds([]);
    expect(map.size).toBe(0);
    expect(state.calls).toBe(0);
  });

  it("按 conditionId 归并（挂单据此 join）", async () => {
    stubResponses([[market("0xA", "Q A", "tok-a"), market("0xB", "Q B", "tok-b")]]);
    const map = await fetchMarketsByTokenIds(["tok-a", "tok-b"]);
    expect(map.get("0xA")?.title).toBe("Q A");
    expect(map.get("0xB")?.subtitle).toBe("Event 0xB");
  });

  it("🔴 >20 token 分块多发（避让 Gamma URL/参数上限）", async () => {
    const tokenIds = Array.from({ length: 45 }, (_, i) => `tok-${i}`);
    const state = stubResponses([[], [], []]); // 45 / 20 = 3 块
    await fetchMarketsByTokenIds(tokenIds);
    expect(state.calls).toBe(3);
  });

  it("🔴 一块失败 → 该块降级为缺失，其余块照常归并", async () => {
    const tokenIds = Array.from({ length: 25 }, (_, i) => `tok-${i}`); // 2 块
    // 第一块失败、第二块成功。
    stubResponses([null, [market("0xB", "Q B", "tok-24")]]);
    const map = await fetchMarketsByTokenIds(tokenIds);
    expect(map.has("0xB")).toBe(true); // 成功块不受失败块牵连
    expect(map.size).toBe(1);
  });
});
