// 单测层（ADR-0051「逻辑不许上浮」）：分档表本身是纯函数，不需要 `QueryClient` / observer /
// fake timers。真接线（这张表挂上去之后 React Query 真的按它重试）另见 `.integration.test.ts`。
import { describe, expect, it } from "vitest";

import { mobileQueryDefaults, retryDelay, retryQuery } from "./queryDefaults";

/** 造一条带真实 `Response` 形状的失败——`httpStatusOf` 走的正是这条结构路径。 */
function httpError(status: number): Error {
  return Object.assign(new Error(`HTTP ${String(status)}`), { response: { status } });
}

describe("retryQuery 的分档边界", () => {
  it("4xx（非 408 / 429）一律不重试", () => {
    expect(retryQuery(0, httpError(400))).toBe(false);
    expect(retryQuery(0, httpError(401))).toBe(false);
    expect(retryQuery(0, httpError(403))).toBe(false);
    expect(retryQuery(0, httpError(404))).toBe(false);
    expect(retryQuery(0, httpError(422))).toBe(false);
  });

  it("408 与 5xx 同档，给三次重试", () => {
    expect(retryQuery(0, httpError(408))).toBe(true);
    expect(retryQuery(2, httpError(500))).toBe(true);
    expect(retryQuery(3, httpError(500))).toBe(false);
  });

  it("429 只给一次重试：限流时多打只会把窗口推得更远", () => {
    expect(retryQuery(0, httpError(429))).toBe(true);
    expect(retryQuery(1, httpError(429))).toBe(false);
  });

  it("拿不到响应的传输层错误（切基站 / 断流）同 5xx 档", () => {
    expect(retryQuery(2, new Error("Network request failed"))).toBe(true);
    expect(retryQuery(3, new Error("Network request failed"))).toBe(false);
  });

  it("形状怪异的错误按传输层失败处理，不会因取不到 status 而崩", () => {
    expect(retryQuery(0, Object.assign(new Error("x"), { response: null }))).toBe(true);
    expect(retryQuery(0, Object.assign(new Error("x"), { response: { status: "429" } }))).toBe(
      true,
    );
  });
});

describe("retryDelay 的退避曲线", () => {
  it("非限流档从 1s 起指数退避并封顶 30s", () => {
    expect(retryDelay(0, httpError(503))).toBe(1_000);
    expect(retryDelay(1, httpError(503))).toBe(2_000);
    expect(retryDelay(2, httpError(503))).toBe(4_000);
    expect(retryDelay(20, httpError(503))).toBe(30_000);
  });

  it("429 有 10s 地板（HL 限流后 1 req / 10s），同样封顶 30s", () => {
    expect(retryDelay(0, httpError(429))).toBe(10_000);
    expect(retryDelay(20, httpError(429))).toBe(30_000);
  });
});

describe("金融权威源的保守默认（ADR-0083）", () => {
  it("壳级 staleTime 恒为 0：放宽只准逐 query opt-in", () => {
    expect(mobileQueryDefaults.queries?.staleTime).toBe(0);
  });

  it("写动作不吃 online 挂起、不自动重试：断网点买入不会在联网后自动补发", () => {
    expect(mobileQueryDefaults.mutations?.networkMode).toBe("always");
    expect(mobileQueryDefaults.mutations?.retry).toBe(0);
  });
});
